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
set STARTS_AGAIN=1
"%NODE%" src\server\main.ts
set "ENDED=%ERRORLEVEL%"
if "%ENDED%"=="75" goto update
if "%ENDED%"=="0" exit /b 0
if exist update-old\pending.json goto back
goto failed

rem The button "Update and restart". This file is replaced too, so everything up to the new start has to stand in one line.
:update
(set "OPEN_BROWSER=0" & update-next\node\node.exe update-next\src\server\swap.ts forward & "%~f0")

rem A new version that does not start gives way to the one before.
:back
(set "OPEN_BROWSER=0" & update-old\node\node.exe update-old\src\server\swap.ts back & "%~f0")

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
