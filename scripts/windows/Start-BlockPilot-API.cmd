@echo off
REM SPDX-License-Identifier: Apache-2.0
REM BlockPilot Minecraft Panel v1.0.4
REM Purpose: Run the BlockPilotMC API and built web application in a dedicated Windows console.
REM The first argument selects console language: en, zh-TW, or zh-CN.

setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0\..\.."
set "BLOCKPILOT_LOCALE=%~1"
if not defined BLOCKPILOT_LOCALE set "BLOCKPILOT_LOCALE=en"
title BlockPilotMC API

if /I "%BLOCKPILOT_LOCALE%"=="zh-TW" goto :HeaderTW
if /I "%BLOCKPILOT_LOCALE%"=="zh-CN" goto :HeaderZH

:HeaderEN
echo ============================================================
echo   BlockPilotMC v1.0.4
echo   API Console - English
echo ============================================================
echo.
echo [INFO] The browser interface is served by this API process.
echo [INFO] Routine successful polling requests are hidden.
echo [INFO] Press Ctrl+C to stop BlockPilotMC.
echo.
goto :Run

:HeaderTW
echo ============================================================
echo   BlockPilotMC v1.0.4
echo   API 控制台 - 中文繁體
echo ============================================================
echo.
echo [資訊] 瀏覽器介面由此 API 程序提供。
echo [資訊] 已隱藏例行且成功的輪詢請求。
echo [資訊] 按 Ctrl+C 可停止 BlockPilotMC。
echo.
goto :Run

:HeaderZH
echo ============================================================
echo   BlockPilotMC v1.0.4
echo   API 控制台 - 中文简体
echo ============================================================
echo.
echo [信息] 浏览器界面由此 API 进程提供。
echo [信息] 已隐藏例行且成功的轮询请求。
echo [信息] 按 Ctrl+C 可停止 BlockPilotMC。
echo.

:Run
node app.js
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" goto :End
if /I "%BLOCKPILOT_LOCALE%"=="zh-TW" goto :FailedTW
if /I "%BLOCKPILOT_LOCALE%"=="zh-CN" goto :FailedZH

echo.
echo [ERROR] BlockPilotMC API stopped with exit code %EXIT_CODE%.
pause
goto :End

:FailedTW
echo.
echo [錯誤] BlockPilotMC API 已停止，結束代碼：%EXIT_CODE%。
pause
goto :End

:FailedZH
echo.
echo [错误] BlockPilotMC API 已停止，结束代码：%EXIT_CODE%。
pause

:End
exit /b %EXIT_CODE%
