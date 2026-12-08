@echo off
chcp 65001 >nul
title Top 10 Challenge - تحدي العشرة
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [!] Node.js غير مثبت. ثبّت الإصدار 24 أو أحدث من https://nodejs.org ثم أعد التشغيل.
  echo  [!] Node.js is not installed. Install version 24+ from https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo  تثبيت المتطلبات لأول مرة ^(يحتاج إنترنت مرة واحدة فقط^)...
  call npm.cmd ci
  if errorlevel 1 (
    echo  [!] تعذر تثبيت المتطلبات. تحقق من الاتصال بالإنترنت وأعد المحاولة.
    pause
    exit /b 1
  )
)

echo  تجهيز واجهة اللعبة...
call npx.cmd vite build --logLevel error
if errorlevel 1 (
  if not exist "distindex.html" (
    echo  [!] تعذر بناء الواجهة.
    pause
    exit /b 1
  )
  echo  [!] تعذر تحديث الواجهة، سيتم استخدام النسخة السابقة.
)

rem Open the display in the default browser once the server is up.
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start "" http://localhost:3000"
call npm.cmd start
pause
