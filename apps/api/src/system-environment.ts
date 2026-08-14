/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Refreshes environment values that may have changed after BlockPilotMC started.
 *
 * Windows GUI installers update the user/machine registry environment, but an already
 * running Node.js process keeps its old process.env snapshot. Reading the registry here
 * lets newly installed Java become visible without restarting the panel.
 */

import { spawnSync } from 'node:child_process';

function registryValue(key: string, name: string): string | null {
  try {
    const result = spawnSync('reg.exe', ['query', key, '/v', name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    if (result.status !== 0) return null;
    for (const line of String(result.stdout ?? '').split(/\r?\n/)) {
      const match = line.match(/^\s*(\S+)\s+REG_\S+\s+(.+?)\s*$/i);
      if (!match) continue;
      if (match[1]!.toLowerCase() === name.toLowerCase()) return match[2]!.trim();
    }
  } catch {
    // Best effort; the inherited process environment remains usable.
  }
  return null;
}

function envLookup(env: NodeJS.ProcessEnv, name: string) {
  const key = Object.keys(env).find((entry) => entry.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

function expandWindowsVariables(value: string, env: NodeJS.ProcessEnv) {
  return value.replace(/%([^%]+)%/g, (_full, name: string) => envLookup(env, name) ?? `%${name}%`);
}

export function refreshedSystemEnvironment(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  if (process.platform !== 'win32') return env;

  const machineKey = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';
  const userKey = 'HKCU\\Environment';

  const machineJavaHome = registryValue(machineKey, 'JAVA_HOME');
  const userJavaHome = registryValue(userKey, 'JAVA_HOME');
  const javaHome = userJavaHome || machineJavaHome || envLookup(env, 'JAVA_HOME');
  if (javaHome) env.JAVA_HOME = expandWindowsVariables(javaHome, env);

  const machinePath = registryValue(machineKey, 'Path');
  const userPath = registryValue(userKey, 'Path');
  if (machinePath || userPath) {
    const merged = [machinePath, userPath].filter(Boolean).join(';');
    env.PATH = expandWindowsVariables(merged, env);
  }

  return env;
}
