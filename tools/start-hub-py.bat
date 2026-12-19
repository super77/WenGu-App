@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0.."
title WenGu Hub (Python)
echo.
echo   WenGu local hub - Python version. Keep this window open.
echo.

rem 优先用系统安装的 Python（商店那个 python.exe 只是占位符，别用）
set "PY="
if exist "D:\Programs\python3.15.2\python.exe" set "PY=D:\Programs\python3.15.2\python.exe"
if not defined PY (where py >nul 2>&1 && set "PY=py -3")
if not defined PY set "PY=python"

if "%~1"=="" (%PY% tools\wengu-hub.py 8766) else (%PY% tools\wengu-hub.py %~1)
echo.
echo   Hub stopped. Press any key to close.
pause >nul
