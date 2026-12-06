@echo off
chcp 65001 >nul 2>&1
title AutoGrade Pro

REM ============================================================
REM  AutoGrade Pro 启动器  |  双击即可启动
REM ============================================================

setlocal enabledelayedexpansion
cd /d "%~dp0"

set "APP_NAME=AutoGrade Pro"
set "PORT=3000"
set "URL=http://localhost:%PORT%/"

echo.
echo   ============================================
echo      %APP_NAME%  -  智能作业批改助手
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo   [错误] 未找到 Node.js
    echo   请先安装 Node.js 18 或更高版本： https://nodejs.org/
    echo   安装完成后重新双击本文件即可。
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v 2^>nul') do set "NODE_VER=%%v"
echo   [1/4] Node.js 版本：!NODE_VER!

if not exist "node_modules\" (
    echo   [2/4] 首次运行，正在安装依赖（可能需要几分钟）...
    call npm install
    if errorlevel 1 (
        echo   [错误] 依赖安装失败，请检查网络连接后重试。
        echo.
        pause
        exit /b 1
    )
    echo   [2/4] 依赖安装完成
) else (
    echo   [2/4] 依赖已就绪
)

set "PORT_BUSY="
for /f "tokens=5" %%p in ('netstat -ano -p tcp ^| findstr /r /c:":%PORT% .*LISTENING" 2^>nul') do (
    if not defined PORT_BUSY set "PORT_BUSY=%%p"
)
if defined PORT_BUSY (
    echo.
    echo   [提示] 端口 %PORT% 已被占用（进程 !PORT_BUSY!）
    echo          可能是 AutoGrade Pro 已经在运行。
    echo.
    set /p OPEN_NOW="          要打开正在运行的实例吗？(Y/N): "
    if /i "!OPEN_NOW!"=="Y" (
        start "" "%URL%"
        echo   已在浏览器中打开。
    )
    echo.
    echo   若要关闭旧实例并重新启动，请结束进程 !PORT_BUSY! 后再运行。
    echo.
    pause
    exit /b 0
)

echo   [3/4] 正在启动服务...
echo.
echo   ============================================
echo      %APP_NAME% 已启动
echo.
echo      访问地址：!URL!
echo.
echo      * 关闭本窗口即停止服务
echo   ============================================
echo.

start "" cmd /c "timeout /t 4 /nobreak >nul ^& start "" "%URL%""

call npx vite --port %PORT% --host 0.0.0.0

echo.
echo   服务已停止。
echo.
pause
