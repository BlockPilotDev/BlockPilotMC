/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs/promises';
import path from 'node:path';

function isInside(root: string, target: string) {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

export function safePath(root: string, requested = '.') {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, requested);
  if (!isInside(resolvedRoot, resolved)) throw new Error('Invalid path');
  return resolved;
}

async function safeExistingPath(root: string, requested = '.') {
  const resolvedRoot = await fs.realpath(path.resolve(root));
  const lexical = safePath(resolvedRoot, requested);
  const real = await fs.realpath(lexical);
  if (!isInside(resolvedRoot, real)) throw new Error('Symlink escapes the instance directory');
  return { resolvedRoot, target: real };
}

export async function listFiles(root: string, requested = '.') {
  const { resolvedRoot, target } = await safeExistingPath(root, requested);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const result = await Promise.all(entries.map(async (entry) => {
    const full = path.join(target, entry.name);
    const stat = await fs.lstat(full);
    return {
      name: entry.name,
      path: path.relative(resolvedRoot, full) || '.',
      directory: entry.isDirectory(),
      symlink: entry.isSymbolicLink(),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    };
  }));
  return result.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
}

export async function readText(root: string, requested: string) {
  const { target } = await safeExistingPath(root, requested);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('Path is not a file');
  if (stat.size > 2 * 1024 * 1024) throw new Error('File is larger than 2 MB');
  return fs.readFile(target, 'utf8');
}

export async function writeText(root: string, requested: string, content: string) {
  const resolvedRoot = await fs.realpath(path.resolve(root));
  const lexical = safePath(resolvedRoot, requested);
  const parent = await fs.realpath(path.dirname(lexical));
  if (!isInside(resolvedRoot, parent)) throw new Error('Symlink escapes the instance directory');
  try {
    const existing = await fs.realpath(lexical);
    if (!isInside(resolvedRoot, existing)) throw new Error('Symlink escapes the instance directory');
    const stat = await fs.lstat(lexical);
    if (stat.isSymbolicLink()) throw new Error('Editing symbolic links is not allowed');
  } catch (error: any) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await fs.writeFile(lexical, content, 'utf8');
}
