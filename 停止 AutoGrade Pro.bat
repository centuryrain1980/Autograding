@echo off
chcp 65001 >nul 2>&1
title AutoGrade Pro - 停止服务

setlocal enabledelayedexpansion
set "PORT=3000"

echo.
echo   ============================================
echo      正在停止 AutoGrade Pro 服务...
echo   ============================================
echo.

set "FOUND="
for /f "tokens=5" %%p in ('netstat -ano -p tcp ^| findstr /r /c:":%PORT% .*LISTENING" 2^>nul') do (
    if not defined FOUND set "FOUND=%%p"
)

if not defined FOUND (
    echo   没有找到正在运行的服务，可能已经停止。
    echo.
    pause
    exit /b 0
)

for /f "tokens=5" %%p in ('netstat -ano -p tcp ^| findstr /r /c:":%PORT% .*LISTENING" 2^>nul') do (
    taskkill /F /T /PID %%p >nul 2>&1
)

echo   服务已停止（端口 %PORT%）。
echo.
pause
