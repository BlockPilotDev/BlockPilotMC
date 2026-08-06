# SPDX-License-Identifier: Apache-2.0
# BlockPilotMC dependency installer for Windows.
# This helper keeps verbose npm and node-gyp output in runtime/install while showing concise guidance in the launcher.

[CmdletBinding()]
param(
    [ValidateSet('en', 'zh-TW', 'zh-CN')]
    [string]$Locale = 'en'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$LogDirectory = Join-Path $ProjectRoot 'runtime\install'
$InstallStdout = Join-Path $LogDirectory 'npm-install.stdout.log'
$InstallStderr = Join-Path $LogDirectory 'npm-install.stderr.log'
$InstallLog = Join-Path $LogDirectory 'npm-install.log'
$AuditLog = Join-Path $LogDirectory 'npm-audit.log'

New-Item -ItemType Directory -Path $LogDirectory -Force | Out-Null
Remove-Item $InstallStdout, $InstallStderr, $InstallLog, $AuditLog -Force -ErrorAction SilentlyContinue

<# Return a translated launcher message without exposing npm command details to the user. #>
function Get-Text {
    param([Parameter(Mandatory)][string]$Key)

    $Messages = @{
        en = @{
            Installing = '[INFO] Installing project dependencies. Detailed output is being written to:'
            Success = '[INFO] Project dependencies were installed successfully.'
            RequiredMissing = '[ERROR] A required runtime dependency is still missing after npm ci: iconv-lite.'
            Failed = '[ERROR] npm ci failed.'
            Log = '[INFO] Full installation log:'
            NativeTitle = '[INFO] A native Node.js package attempted to compile from source.'
            Prebuilt = '[INFO] BlockPilotMC normally uses the prebuilt better-sqlite3 package on supported Windows x64 systems.'
            PythonFound = '[INFO] Python was detected.'
            PythonMissing = '[MISSING] Python 3 was not detected.'
            VsFound = '[INFO] Visual Studio C++ Build Tools were detected.'
            VsMissing = '[MISSING] Visual Studio 2022 Build Tools with Desktop development with C++ was not detected.'
            Fallback = '[INFO] If the package still falls back to node-gyp, install the missing build tools, reopen this console, and run the launcher again.'
            PythonInstall = '        winget install --id Python.Python.3.12 --exact'
            VsInstall = '        winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"'
            Tail = '[INFO] Last npm error lines:'
            AuditClean = '[INFO] npm production dependency audit completed without high-severity findings.'
            AuditWarning = '[WARN] npm reported high-severity production dependency findings. Startup will continue; review:'
            AuditUnavailable = '[WARN] npm audit could not complete. Startup will continue; review:'
        }
        'zh-TW' = @{
            Installing = '[資訊] 正在安裝專案相依套件，完整輸出會保存到：'
            Success = '[資訊] 專案相依套件安裝完成。'
            RequiredMissing = '[錯誤] npm ci 完成後仍缺少必要執行相依套件：iconv-lite。'
            Failed = '[錯誤] npm ci 執行失敗。'
            Log = '[資訊] 完整安裝紀錄：'
            NativeTitle = '[資訊] 有原生 Node.js 套件嘗試從原始碼編譯。'
            Prebuilt = '[資訊] 在支援的 Windows x64 環境中，BlockPilotMC 正常情況會直接使用 better-sqlite3 預編譯檔。'
            PythonFound = '[資訊] 已偵測到 Python。'
            PythonMissing = '[缺少] 未偵測到 Python 3。'
            VsFound = '[資訊] 已偵測到 Visual Studio C++ Build Tools。'
            VsMissing = '[缺少] 未偵測到含「使用 C++ 的桌面開發」工作負載的 Visual Studio 2022 Build Tools。'
            Fallback = '[資訊] 若套件仍退回 node-gyp 編譯，請安裝缺少的建置工具、重新開啟控制台，再執行啟動檔。'
            PythonInstall = '        winget install --id Python.Python.3.12 --exact'
            VsInstall = '        winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"'
            Tail = '[資訊] npm 最後幾行錯誤：'
            AuditClean = '[資訊] npm 正式環境相依套件稽核完成，未發現高嚴重度項目。'
            AuditWarning = '[警告] npm 回報正式環境相依套件有高嚴重度項目；不阻止啟動，請查看：'
            AuditUnavailable = '[警告] npm audit 未能完成；不阻止啟動，請查看：'
        }
        'zh-CN' = @{
            Installing = '[信息] 正在安装项目依赖，完整输出会保存到：'
            Success = '[信息] 项目依赖安装完成。'
            RequiredMissing = '[错误] npm ci 完成后仍缺少必要运行依赖：iconv-lite。'
            Failed = '[错误] npm ci 执行失败。'
            Log = '[信息] 完整安装日志：'
            NativeTitle = '[信息] 有原生 Node.js 软件包尝试从源代码编译。'
            Prebuilt = '[信息] 在支持的 Windows x64 环境中，BlockPilotMC 正常会直接使用 better-sqlite3 预编译文件。'
            PythonFound = '[信息] 已检测到 Python。'
            PythonMissing = '[缺少] 未检测到 Python 3。'
            VsFound = '[信息] 已检测到 Visual Studio C++ Build Tools。'
            VsMissing = '[缺少] 未检测到包含“使用 C++ 的桌面开发”工作负载的 Visual Studio 2022 Build Tools。'
            Fallback = '[信息] 如果软件包仍回退到 node-gyp 编译，请安装缺少的构建工具、重新打开控制台，再运行启动文件。'
            PythonInstall = '        winget install --id Python.Python.3.12 --exact'
            VsInstall = '        winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"'
            Tail = '[信息] npm 最后几行错误：'
            AuditClean = '[信息] npm 生产依赖审计完成，未发现高严重度项目。'
            AuditWarning = '[警告] npm 报告生产依赖存在高严重度项目；不会阻止启动，请查看：'
            AuditUnavailable = '[警告] npm audit 未能完成；不会阻止启动，请查看：'
        }
    }

    return $Messages[$Locale][$Key]
}

<# Detect Python for the node-gyp fallback path. #>
function Test-PythonAvailable {
    foreach ($Candidate in @('py.exe', 'python.exe', 'python3.exe')) {
        $Command = Get-Command $Candidate -ErrorAction SilentlyContinue
        if (-not $Command) { continue }
        try {
            if ($Candidate -eq 'py.exe') {
                & $Command.Source -3 --version *> $null
            } else {
                & $Command.Source --version *> $null
            }
            if ($LASTEXITCODE -eq 0) { return $true }
        } catch {
            continue
        }
    }
    return $false
}

<# Detect the x64/x86 Visual C++ toolchain component used by node-gyp. #>
function Test-VisualCppBuildTools {
    $VsWhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (-not (Test-Path $VsWhere)) { return $false }
    try {
        $InstallPath = & $VsWhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        return -not [string]::IsNullOrWhiteSpace(($InstallPath | Select-Object -First 1))
    } catch {
        return $false
    }
}

<# Run npm with separate log files so a long node-gyp trace does not flood the launcher window. #>
function Invoke-NpmLogged {
    param(
        [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][string]$StdoutPath,
        [Parameter(Mandatory)][string]$StderrPath
    )

    $NpmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $NpmCommand) { $NpmCommand = Get-Command npm -ErrorAction Stop }
    $Process = Start-Process -FilePath $NpmCommand.Source -ArgumentList $Arguments -WorkingDirectory $ProjectRoot -NoNewWindow -Wait -PassThru -RedirectStandardOutput $StdoutPath -RedirectStandardError $StderrPath
    return $Process.ExitCode
}

Write-Host (Get-Text 'Installing')
Write-Host "       $InstallLog"

$InstallExitCode = Invoke-NpmLogged -Arguments @('ci', '--no-audit', '--fund=false') -StdoutPath $InstallStdout -StderrPath $InstallStderr
@(
    '===== STDOUT ====='
    (Get-Content $InstallStdout -ErrorAction SilentlyContinue)
    ''
    '===== STDERR ====='
    (Get-Content $InstallStderr -ErrorAction SilentlyContinue)
) | Set-Content -Path $InstallLog -Encoding UTF8

if ($InstallExitCode -ne 0) {
    Write-Host (Get-Text 'Failed') -ForegroundColor Red
    Write-Host (Get-Text 'Log')
    Write-Host "       $InstallLog"

    $RawLog = Get-Content $InstallLog -Raw -ErrorAction SilentlyContinue
    if ($RawLog -match '(?i)node-gyp|find Python|find VS|better-sqlite3') {
        Write-Host ''
        Write-Host (Get-Text 'NativeTitle') -ForegroundColor Yellow
        Write-Host (Get-Text 'Prebuilt')

        if (Test-PythonAvailable) {
            Write-Host (Get-Text 'PythonFound') -ForegroundColor Green
        } else {
            Write-Host (Get-Text 'PythonMissing') -ForegroundColor Yellow
            Write-Host (Get-Text 'PythonInstall')
        }

        if (Test-VisualCppBuildTools) {
            Write-Host (Get-Text 'VsFound') -ForegroundColor Green
        } else {
            Write-Host (Get-Text 'VsMissing') -ForegroundColor Yellow
            Write-Host (Get-Text 'VsInstall')
        }
        Write-Host (Get-Text 'Fallback')
    }

    Write-Host ''
    Write-Host (Get-Text 'Tail')
    Get-Content $InstallLog -Tail 24 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "       $_" }
    exit $InstallExitCode
}



# Verify dependencies used directly by BlockPilotMC source code before reporting success.
$NodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $NodeCommand) { $NodeCommand = Get-Command node -ErrorAction Stop }
$VerifyProcess = Start-Process -FilePath $NodeCommand.Source -ArgumentList @('-e', "require.resolve('iconv-lite')") -WorkingDirectory $ProjectRoot -NoNewWindow -Wait -PassThru
if ($VerifyProcess.ExitCode -ne 0) {
    Write-Host (Get-Text 'RequiredMissing') -ForegroundColor Red
    Write-Host (Get-Text 'Log')
    Write-Host "       $InstallLog"
    exit 1
}

Write-Host (Get-Text 'Success') -ForegroundColor Green

# Audit production dependencies separately. Audit findings are reported but never trigger an automatic breaking update.
$AuditStdout = Join-Path $LogDirectory 'npm-audit.stdout.log'
$AuditStderr = Join-Path $LogDirectory 'npm-audit.stderr.log'
$AuditExitCode = Invoke-NpmLogged -Arguments @('audit', '--omit=dev', '--audit-level=high') -StdoutPath $AuditStdout -StderrPath $AuditStderr
@(
    '===== STDOUT ====='
    (Get-Content $AuditStdout -ErrorAction SilentlyContinue)
    ''
    '===== STDERR ====='
    (Get-Content $AuditStderr -ErrorAction SilentlyContinue)
) | Set-Content -Path $AuditLog -Encoding UTF8
Remove-Item $AuditStdout, $AuditStderr -Force -ErrorAction SilentlyContinue

if ($AuditExitCode -eq 0) {
    Write-Host (Get-Text 'AuditClean') -ForegroundColor Green
} elseif ((Get-Content $AuditLog -Raw -ErrorAction SilentlyContinue) -match '(?i)vulnerabilit|high|critical') {
    Write-Host (Get-Text 'AuditWarning') -ForegroundColor Yellow
    Write-Host "       $AuditLog"
} else {
    Write-Host (Get-Text 'AuditUnavailable') -ForegroundColor Yellow
    Write-Host "       $AuditLog"
}

Remove-Item $InstallStdout, $InstallStderr -Force -ErrorAction SilentlyContinue
exit 0
