@echo off
setlocal DisableDelayedExpansion
title Install Vimber in WSL 2
echo Vimber runs in the default Linux distribution with WSLg.
echo Choose Ubuntu 24.04 or Debian 12 or newer. Keep your projects and agent CLIs there.
if not exist "%SystemRoot%\System32\wsl.exe" goto setup
"%SystemRoot%\System32\wsl.exe" --cd "%~dp0." --exec /bin/bash ./Install-Vimber.sh
if errorlevel 1 goto setup
echo Installed. Start Vimber from the Windows Start menu or run wsl --exec vimber
pause
exit /b 0

:setup
echo.
echo Installation did not finish. See any error above. In PowerShell:
echo   wsl --list --verbose
echo   wsl --update
echo For a new WSL installation, run as administrator, reboot if asked, and create a Linux user:
echo   wsl --install -d Ubuntu-24.04
echo To choose a distribution without changing the default, open PowerShell in this folder:
echo   wsl -d Ubuntu-24.04 --exec bash ./Install-Vimber.sh
echo https://learn.microsoft.com/windows/wsl/tutorials/gui-apps
pause
exit /b 1
