@echo off
setlocal
title osapik
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on this PC.
  echo Install Node.js 20+ or use the packaged release build in the release folder.
  pause
  exit /b 1
)

if exist "%~dp0dist\index.js" (
  node "%~dp0dist\index.js" share
  if errorlevel 1 (
    echo.
    echo osapik stopped because of an error.
    pause
    exit /b 1
  )
  exit /b 0
)

echo osapik is not built yet.
echo Run:
echo   npm install
echo   npm run build
echo Then double-click this file again.
pause
exit /b 1
