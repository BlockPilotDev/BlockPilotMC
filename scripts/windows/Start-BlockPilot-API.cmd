@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.2
REM Purpose: Run the BlockPilotMC API and built web application in a dedicated Windows console.
REM Maintenance: Keep this file quiet; normal polling requests are filtered by the API logger.

setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0\..\.."
title BlockPilotMC API v1.0.2

echo ============================================================
echo   BlockPilot Minecraft Panel v1.0.2
echo   API Console
echo ============================================================
echo.
echo [INFO] The browser interface is served by this API process.
echo [INFO] Routine successful polling requests are hidden to keep this window readable.
echo [INFO] Press Ctrl+C to stop BlockPilotMC.
echo.

node app.js
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] BlockPilotMC API stopped with exit code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
