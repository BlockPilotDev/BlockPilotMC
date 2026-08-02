@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.0
REM Purpose: Check npm, install Node.js when needed, install dependencies, build the project, and start the panel.
REM Maintenance: Keep installation behavior, requirements, and error messages synchronized with the public documentation.

setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title BlockPilot Minecraft Panel v1.0.0 - English

call :PrintHeader
call :EnsureNpm
if errorlevel 1 goto :Failed

REM Install dependencies only when node_modules is missing or package-lock.json has changed.
set "NEED_INSTALL=0"
if not exist "node_modules\" set "NEED_INSTALL=1"
if not exist "package-lock.json" (
  echo [ERROR] package-lock.json was not found. Make sure the source archive was extracted completely.
  goto :Failed
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-FileHash -Algorithm SHA256 'package-lock.json').Hash"`) do set "CURRENT_LOCK_HASH=%%H"
if not defined CURRENT_LOCK_HASH (
  echo [WARN] The package-lock.json hash could not be calculated. npm install will run again.
  set "NEED_INSTALL=1"
)

set "SAVED_LOCK_HASH="
if exist ".blockpilot-npm-lock.sha256" set /p SAVED_LOCK_HASH=<".blockpilot-npm-lock.sha256"
if /I not "!CURRENT_LOCK_HASH!"=="!SAVED_LOCK_HASH!" set "NEED_INSTALL=1"

if "!NEED_INSTALL!"=="1" (
  echo [INFO] Installing or updating project dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    goto :Failed
  )
  if defined CURRENT_LOCK_HASH >".blockpilot-npm-lock.sha256" echo !CURRENT_LOCK_HASH!
) else (
  echo [INFO] npm and project dependencies are ready. Installation was skipped.
)

REM GitHub source archives do not include dist folders, so build the API and web interface before startup.
echo [INFO] Building BlockPilotMC...
call npm run build
if errorlevel 1 (
  echo [ERROR] The BlockPilotMC build failed.
  goto :Failed
)

echo [INFO] Starting the BlockPilotMC console...
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] BlockPilotMC stopped with exit code %EXIT_CODE%.
  goto :Failed
)
exit /b 0

:EnsureNpm
REM Use the installed npm when available; otherwise install Node.js LTS through winget.
where npm >nul 2>&1
if not errorlevel 1 (
  for /f "usebackq delims=" %%V in (`npm --version`) do echo [INFO] npm %%V detected.
  exit /b 0
)

echo [WARN] npm was not found. The launcher will try to install Node.js LTS, including npm, through winget.
where winget >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm is unavailable and winget cannot be used to install Node.js automatically.
  echo [INFO] Install Node.js 22 or later from the official Node.js website, then run this file again.
  exit /b 1
)

winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
  echo [ERROR] The automatic Node.js LTS installation failed.
  exit /b 1
)

REM Add the common Node.js installation path to this console session so Windows does not need to be restarted.
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was installed, but npm is still unavailable in this console.
  echo [INFO] Close this window and run Start-BlockPilot-EN.bat again.
  exit /b 1
)
exit /b 0

:PrintHeader
echo ============================================================
echo   BlockPilot Minecraft Panel v1.0.0
echo   Windows Source Startup Console - English
echo ============================================================
echo.
exit /b 0

:Failed
echo.
echo [INFO] Review the messages above to identify the startup problem.
pause
exit /b 1
