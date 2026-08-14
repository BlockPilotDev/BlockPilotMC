@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.5
REM Purpose: Open app.js directly in a dedicated Windows console so Ctrl+C is handled by BlockPilotMC itself.
REM The first argument selects console language: en, zh-TW, or zh-CN.

setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0\..\.."
set "BLOCKPILOT_LOCALE=%~1"
set "BLOCKPILOT_HOLD_ON_STARTUP_ERROR=1"
if not defined BLOCKPILOT_LOCALE set "BLOCKPILOT_LOCALE=en"

where node >nul 2>&1
if errorlevel 1 exit /b 1
if not exist "app.js" exit /b 1

set "API_TITLE=BlockPilotMC API - English"
if /I "%BLOCKPILOT_LOCALE%"=="zh-TW" set "API_TITLE=BlockPilotMC API - 中文繁體"
if /I "%BLOCKPILOT_LOCALE%"=="zh-CN" set "API_TITLE=BlockPilotMC API - 中文简体"

REM Important: launch node.exe directly, not `cmd /c call <batch>`.
REM This keeps the native "Terminate batch job (Y/N)?" prompt out of the API console.
REM app.js / apps/api/src/index.ts owns the Ctrl+C Y/N confirmation before services are closed.
start "%API_TITLE%" /D "%CD%" node app.js
if errorlevel 1 exit /b 1
exit /b 0
