# SPDX-License-Identifier: Apache-2.0
# BlockPilot Minecraft Panel
# 功能說明：此 PowerShell 腳本用於 Windows 診斷或維護。
# 維護原則：具破壞性的指令與必要權限必須明確註解。

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Write-Host 'BlockPilot Java PID 診斷' -ForegroundColor Cyan
Write-Host '正在列出目前 Windows 上的 java.exe / javaw.exe…'
Write-Host ''

$rows = Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match '^javaw?\.exe$' } |
  ForEach-Object {
    $process = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    [PSCustomObject]@{
      PID = $_.ProcessId
      ParentPID = $_.ParentProcessId
      Name = $_.Name
      CPUSeconds = if ($process) { [math]::Round($process.CPU, 2) } else { $null }
      WorkingSetMB = if ($process) { [math]::Round($process.WorkingSet64 / 1MB, 1) } else { $null }
      Executable = $_.ExecutablePath
      CommandLine = $_.CommandLine
    }
  }

if (-not $rows) {
  Write-Host '目前沒有找到 Java 程序。' -ForegroundColor Yellow
  exit 1
}

$rows | Format-List
Write-Host '請確認 CommandLine 中的 -jar 檔名，是否就是 BlockPilot 內該伺服器設定的 JAR。' -ForegroundColor Green
