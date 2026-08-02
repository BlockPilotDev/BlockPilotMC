@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.1
REM 功能说明：检查 npm、必要时安装 Node.js、安装依赖、构建项目并启动控制台。
REM 维护原则：安装流程、运行要求与错误信息如有调整，必须同步更新公开文档。

setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title BlockPilot Minecraft Panel v1.0.1 - 中文简体

call :PrintHeader
call :EnsureNpm
if errorlevel 1 goto :Failed

REM 仅在 node_modules 不存在或 package-lock.json 已变更时执行 npm install，避免每次启动重复下载。
set "NEED_INSTALL=0"
if not exist "node_modules\" set "NEED_INSTALL=1"
if not exist "package-lock.json" (
  echo [错误] 找不到 package-lock.json，请确认源码已完整解压。
  goto :Failed
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-FileHash -Algorithm SHA256 'package-lock.json').Hash"`) do set "CURRENT_LOCK_HASH=%%H"
if not defined CURRENT_LOCK_HASH (
  echo [警告] 无法计算 package-lock.json 哈希，将重新执行 npm install。
  set "NEED_INSTALL=1"
)

set "SAVED_LOCK_HASH="
if exist ".blockpilot-npm-lock.sha256" set /p SAVED_LOCK_HASH=<".blockpilot-npm-lock.sha256"
if /I not "!CURRENT_LOCK_HASH!"=="!SAVED_LOCK_HASH!" set "NEED_INSTALL=1"

if "!NEED_INSTALL!"=="1" (
  echo [信息] 正在安装或更新项目依赖...
  call npm install
  if errorlevel 1 (
    echo [错误] npm install 执行失败。
    goto :Failed
  )
  if defined CURRENT_LOCK_HASH >".blockpilot-npm-lock.sha256" echo !CURRENT_LOCK_HASH!
) else (
  echo [信息] npm 与项目依赖已就绪，跳过安装。
)

REM GitHub 源码不包含 dist，启动前必须先构建 API 与 Web 界面。
echo [信息] 正在构建 BlockPilotMC...
call npm run build
if errorlevel 1 (
  echo [错误] BlockPilotMC 构建失败。
  goto :Failed
)

echo [信息] 正在打开 BlockPilotMC 控制台...
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [错误] BlockPilotMC 已停止，错误码：%EXIT_CODE%
  goto :Failed
)
exit /b 0

:EnsureNpm
REM 优先使用系统现有的 npm；找不到时，再通过 winget 安装包含 npm 的 Node.js LTS。
where npm >nul 2>&1
if not errorlevel 1 (
  for /f "usebackq delims=" %%V in (`npm --version`) do echo [信息] 已检测到 npm %%V。
  exit /b 0
)

echo [警告] 未检测到 npm，将尝试通过 winget 安装 Node.js LTS（包含 npm）。
where winget >nul 2>&1
if errorlevel 1 (
  echo [错误] 此电脑没有 npm，也无法使用 winget 自动安装 Node.js。
  echo [信息] 请先从 Node.js 官方网站安装 Node.js 22 或更高版本，再重新运行本文件。
  exit /b 1
)

winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
  echo [错误] Node.js LTS 自动安装失败。
  exit /b 1
)

REM 将常见 Node.js 安装路径加入本次控制台 PATH，避免要求用户立即重启 Windows。
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where npm >nul 2>&1
if errorlevel 1 (
  echo [错误] Node.js 已安装，但当前控制台仍找不到 npm。
  echo [信息] 请关闭此窗口后重新运行 Start-BlockPilot-ZH.bat。
  exit /b 1
)
exit /b 0

:PrintHeader
echo ============================================================
echo   BlockPilot Minecraft Panel v1.0.1
echo   Windows 源码启动控制台 - 中文简体
echo ============================================================
echo.
exit /b 0

:Failed
echo.
echo [信息] 请根据上方信息检查启动问题。
pause
exit /b 1
