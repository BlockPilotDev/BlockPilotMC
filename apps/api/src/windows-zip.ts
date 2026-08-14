/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Windows live-world ZIP helper.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runPowerShell(script: string, env: Record<string, string>) {
  return execFileAsync('powershell.exe', [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-Command', script,
  ], {
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function ensureWindows() {
  if (process.platform !== 'win32') throw new Error('ZIP 世界備份測試目前僅支援 Windows');
}

export async function createWindowsWorldZip(
  sourceDirectory: string,
  selectedEntries: string[],
  outputFile: string,
) {
  ensureWindows();
  const source = path.resolve(sourceDirectory);
  const output = path.resolve(outputFile);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.rmSync(output, { force: true });

  const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$source=[IO.Path]::GetFullPath($env:BP_SOURCE).TrimEnd('\')
$output=[IO.Path]::GetFullPath($env:BP_OUTPUT)
$entries=@(ConvertFrom-Json -InputObject $env:BP_ENTRIES)

$fileStream=[IO.File]::Open($output,[IO.FileMode]::Create,[IO.FileAccess]::Write,[IO.FileShare]::None)
$zip=New-Object IO.Compression.ZipArchive($fileStream,[IO.Compression.ZipArchiveMode]::Create,$false)

try {
  foreach($entry in $entries) {
    $root=Join-Path $source ([string]$entry)
    if(-not (Test-Path -LiteralPath $root -PathType Container)) {
      throw ("找不到世界資料夾: " + $root)
    }

    Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
      if($_.Name -ine 'session.lock') {
        $full=$_.FullName
        $relative=$full.Substring($source.Length).TrimStart('\').Replace('\','/')
        $input=$null

        for($attempt=1; $attempt -le 6; $attempt++) {
          try {
            $share=[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
            $input=[IO.File]::Open($full,[IO.FileMode]::Open,[IO.FileAccess]::Read,$share)
            break
          } catch {
            if($attempt -ge 6) {
              throw ("ZIP 無法讀取世界檔案: " + $relative + "；" + $_.Exception.Message)
            }
            Start-Sleep -Milliseconds (120 * $attempt)
          }
        }

        try {
          $zipEntry=$zip.CreateEntry($relative,[IO.Compression.CompressionLevel]::Optimal)
          $outputStream=$zipEntry.Open()
          try {
            $input.CopyTo($outputStream)
          } finally {
            $outputStream.Dispose()
          }
        } finally {
          if($null -ne $input) { $input.Dispose() }
        }
      }
    }
  }
} finally {
  $zip.Dispose()
  $fileStream.Dispose()
}
`;

  try {
    await runPowerShell(script, {
      BP_SOURCE: source,
      BP_OUTPUT: output,
      BP_ENTRIES: JSON.stringify(selectedEntries),
    });
  } catch (error: any) {
    fs.rmSync(output, { force: true });
    const detail = String(error?.stderr || error?.stdout || error?.message || error || 'unknown error').trim();
    throw new Error(`Windows ZIP 世界備份失敗：${detail.slice(0, 1800)}`);
  }

  if (!fs.existsSync(output) || fs.statSync(output).size <= 0) {
    fs.rmSync(output, { force: true });
    throw new Error('Windows ZIP 世界備份失敗：ZIP 檔案未成功建立');
  }
}

export async function listWindowsZipEntries(archive: string): Promise<string[]> {
  ensureWindows();
  const resolved = path.resolve(archive);
  const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Path]::GetFullPath($env:BP_ARCHIVE)
$zip=[IO.Compression.ZipFile]::OpenRead($archive)
try {
  @($zip.Entries | ForEach-Object { $_.FullName }) | ConvertTo-Json -Compress
} finally {
  $zip.Dispose()
}
`;

  const { stdout } = await runPowerShell(script, { BP_ARCHIVE: resolved });
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as string | string[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

export async function extractWindowsZip(archive: string, destination: string) {
  ensureWindows();
  const resolvedArchive = path.resolve(archive);
  const resolvedDestination = path.resolve(destination);
  fs.mkdirSync(resolvedDestination, { recursive: true });

  const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Path]::GetFullPath($env:BP_ARCHIVE)
$destination=[IO.Path]::GetFullPath($env:BP_DESTINATION)
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$destination)
`;

  try {
    await runPowerShell(script, {
      BP_ARCHIVE: resolvedArchive,
      BP_DESTINATION: resolvedDestination,
    });
  } catch (error: any) {
    const detail = String(error?.stderr || error?.stdout || error?.message || error || 'unknown error').trim();
    throw new Error(`Windows ZIP 還原失敗：${detail.slice(0, 1800)}`);
  }
}
