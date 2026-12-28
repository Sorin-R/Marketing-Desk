@echo off
setlocal
cd /d "%~dp0"
title Marketing Desk
rem The app prints UTF-8. Without this, letters with an accent in the name of a folder look wrong.
chcp 65001 >nul 2>nul

rem The ready-made package brings its own Node.js in the "node" folder. The source code uses the installed one.
set "NODE=%~dp0node\node.exe"
if exist "%NODE%" goto start
set "NODE=node"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 goto nonode

node scripts\prepare.ts
if errorlevel 1 goto failed

:start
if not defined OPEN_BROWSER set OPEN_BROWSER=1
"%NODE%" src\server\main.ts
if errorlevel 1 goto failed
exit /b 0

:nonode
echo.
echo   Marketing Desk needs Node.js 24 or newer.
echo   Install the LTS version from https://nodejs.org and start this file again.
echo.
pause
exit /b 1

:failed
echo.
echo   Marketing Desk stopped because of a problem. The lines above say why.
echo.
pause
exit /b 1
