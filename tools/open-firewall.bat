@echo off
chcp 65001 >nul
title WenGu Hub - allow through firewall

rem Right-click this file -> "Run as administrator" once.
rem After that, phones / iPad / other PCs on the same WiFi can reach http://this-pc:8766/

net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo   Please right-click this file and choose "Run as administrator".
  echo.
  pause
  exit /b 1
)

netsh advfirewall firewall delete rule name="WenGu Hub 8766" >nul 2>&1
netsh advfirewall firewall add rule name="WenGu Hub 8766" dir=in action=allow protocol=TCP localport=8766 profile=private
if errorlevel 1 (
  echo.
  echo   Failed. Try again as administrator.
) else (
  echo.
  echo   OK. Port 8766 is now open for the private network (same WiFi).
)
echo.
pause
