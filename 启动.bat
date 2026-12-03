@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONUNBUFFERED=1
title 上海地铁次卡最优规划器 (61591)

if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /i "%%A"=="PYTHON_EXE" set "PY=%%B"
    if /i "%%A"=="SH_METRO_CALC_PORT" set "SH_METRO_CALC_PORT=%%B"
  )
)
if "%PY%"=="" set "PY=python"
if not exist "%PY%" (
  where python >nul 2>&1
  if not errorlevel 1 (
    set "PY=python"
  ) else (
    echo [ERROR] Python not found. Please install Python 3.8+ or configure PYTHON_EXE in .env
    pause
    exit /b 1
  )
)

echo Stopping old server on port 61591...
for /f "tokens=5" %%A in ('netstat -ano ^| findstr ":61591 " ^| findstr "LISTENING"') do (
  echo   kill PID %%A
  taskkill /F /PID %%A >nul 2>&1
)

echo.
echo Starting sh_metro_calc on http://127.0.0.1:61591/ ...
"%PY%" web_app.py
pause
