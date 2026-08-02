@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.0
REM 功能說明：檢查 npm、必要時安裝 Node.js、安裝相依套件、建置專案並啟動控制台。
REM 維護原則：安裝流程、執行需求與錯誤訊息若有調整，必須同步更新公開文件。

setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title BlockPilot Minecraft Panel v1.0.0 - 中文繁體

call :PrintHeader
call :EnsureNpm
if errorlevel 1 goto :Failed

REM 僅在 node_modules 不存在或 package-lock.json 已變更時執行 npm install，避免每次啟動重複下載。
set "NEED_INSTALL=0"
if not exist "node_modules\" set "NEED_INSTALL=1"
if not exist "package-lock.json" (
  echo [錯誤] 找不到 package-lock.json，請確認原始碼已完整解壓縮。
  goto :Failed
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-FileHash -Algorithm SHA256 'package-lock.json').Hash"`) do set "CURRENT_LOCK_HASH=%%H"
if not defined CURRENT_LOCK_HASH (
  echo [警告] 無法計算 package-lock.json 雜湊，將重新執行 npm install。
  set "NEED_INSTALL=1"
)

set "SAVED_LOCK_HASH="
if exist ".blockpilot-npm-lock.sha256" set /p SAVED_LOCK_HASH=<".blockpilot-npm-lock.sha256"
if /I not "!CURRENT_LOCK_HASH!"=="!SAVED_LOCK_HASH!" set "NEED_INSTALL=1"

if "!NEED_INSTALL!"=="1" (
  echo [資訊] 正在安裝或更新專案相依套件...
  call npm install
  if errorlevel 1 (
    echo [錯誤] npm install 執行失敗。
    goto :Failed
  )
  if defined CURRENT_LOCK_HASH >".blockpilot-npm-lock.sha256" echo !CURRENT_LOCK_HASH!
) else (
  echo [資訊] npm 與專案相依套件已就緒，略過安裝。
)

REM GitHub 原始碼不包含 dist，啟動前必須先建置 API 與 Web 介面。
echo [資訊] 正在建置 BlockPilotMC...
call npm run build
if errorlevel 1 (
  echo [錯誤] BlockPilotMC 建置失敗。
  goto :Failed
)

echo [資訊] 正在開啟 BlockPilotMC 控制台...
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [錯誤] BlockPilotMC 已停止，錯誤碼：%EXIT_CODE%
  goto :Failed
)
exit /b 0

:EnsureNpm
REM 優先使用系統現有的 npm；找不到時，再透過 winget 安裝包含 npm 的 Node.js LTS。
where npm >nul 2>&1
if not errorlevel 1 (
  for /f "usebackq delims=" %%V in (`npm --version`) do echo [資訊] 已偵測 npm %%V。
  exit /b 0
)

echo [警告] 未偵測到 npm，將嘗試透過 winget 安裝 Node.js LTS（包含 npm）。
where winget >nul 2>&1
if errorlevel 1 (
  echo [錯誤] 此電腦沒有 npm，也無法使用 winget 自動安裝 Node.js。
  echo [資訊] 請先從 Node.js 官方網站安裝 Node.js 22 或更新版本，再重新執行本檔案。
  exit /b 1
)

winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
  echo [錯誤] Node.js LTS 自動安裝失敗。
  exit /b 1
)

REM 將常見 Node.js 安裝位置加入本次控制台 PATH，避免要求使用者立刻重新啟動 Windows。
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where npm >nul 2>&1
if errorlevel 1 (
  echo [錯誤] Node.js 已安裝，但目前控制台仍找不到 npm。
  echo [資訊] 請關閉此視窗後重新執行 Start-BlockPilot-TW.bat。
  exit /b 1
)
exit /b 0

:PrintHeader
echo ============================================================
echo   BlockPilot Minecraft Panel v1.0.0
echo   Windows 原始碼啟動控制台 - 中文繁體
echo ============================================================
echo.
exit /b 0

:Failed
echo.
echo [資訊] 請依照上方訊息檢查啟動問題。
pause
exit /b 1
