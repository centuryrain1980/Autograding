@echo off
chcp 65001 >nul 2>&1
title AutoGrade Pro - 更新到最新版

cd /d "%~dp0"

echo.
echo   ============================================
echo      AutoGrade Pro  一键更新
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo   [错误] 未找到 Node.js，请先安装： https://nodejs.org/
    echo.
    pause
    exit /b 1
)

node update.cjs
echo.
pause
