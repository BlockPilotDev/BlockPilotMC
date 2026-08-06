/*
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilotMC dependency regression checks.
 * The checks keep Windows prebuilt SQLite support and the static-file dependency chain on the reviewed versions.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));

const rootPackage = readJson('package.json');
const apiPackage = readJson('apps/api/package.json');
const webPackage = readJson('apps/web/package.json');
const lock = readJson('package-lock.json');
const lockPackages = lock.packages ?? {};

/** Require an exact value and collect all failures before returning a non-zero exit code. */
function expectEqual(actual, expected, label) {
  if (actual !== expected) failures.push(`${label}: expected ${expected}, received ${String(actual)}`);
}

const expectedVersion = '1.0.4';

for (const [label, metadata] of [
  ['package.json', rootPackage],
  ['apps/api/package.json', apiPackage],
  ['apps/web/package.json', webPackage],
]) {
  expectEqual(metadata.version, expectedVersion, `${label} version`);
}
expectEqual(lock.version, expectedVersion, 'package-lock.json version');
expectEqual(lockPackages['']?.version, expectedVersion, 'package-lock root package version');
expectEqual(lockPackages['apps/api']?.version, expectedVersion, 'package-lock API workspace version');
expectEqual(lockPackages['apps/web']?.version, expectedVersion, 'package-lock Web workspace version');

expectEqual(apiPackage.dependencies?.['better-sqlite3'], '13.0.2', 'API better-sqlite3 dependency');
expectEqual(lockPackages['node_modules/better-sqlite3']?.version, '13.0.2', 'locked better-sqlite3 version');
if ('hasInstallScript' in (lockPackages['node_modules/better-sqlite3'] ?? {})) {
  failures.push('better-sqlite3 13.0.2 must not be marked with an automatic install script');
}

expectEqual(apiPackage.dependencies?.['@fastify/static'], '10.1.2', 'API @fastify/static dependency');
expectEqual(lockPackages['node_modules/@fastify/static']?.version, '10.1.2', 'locked @fastify/static version');
expectEqual(lockPackages['node_modules/glob']?.version, '13.0.6', 'locked glob version');
expectEqual(apiPackage.dependencies?.['iconv-lite'], '0.7.3', 'API iconv-lite dependency');
expectEqual(lockPackages['node_modules/iconv-lite']?.version, '0.7.3', 'locked iconv-lite version');

const serializedLock = JSON.stringify(lock);
if (serializedLock.includes('better-sqlite3-13.0.1.tgz')) failures.push('package-lock still references better-sqlite3 13.0.1');
if (/"version":"11\.1\.0"/.test(serializedLock) || serializedLock.includes('glob-11.1.0.tgz')) failures.push('package-lock still references deprecated glob 11.1.0');

if (failures.length > 0) {
  console.error('[deps] Dependency checks failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('[deps] Dependency versions and Windows prebuilt-module safeguards passed.');
