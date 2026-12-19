@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0.."
title WenGu Hub
echo.
echo   WenGu local hub  ^(keep this window open^)
echo   iPad / iPhone / WeChat on the same WiFi share this one data file.
echo.
if "%~1"=="" (node tools\wengu-hub.js 8766) else (node tools\wengu-hub.js %~1)
echo.
echo   Hub stopped. Press any key to close.
pause >nul
