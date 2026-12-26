@echo off
rem Fatewright: one window, like Discord. Starts the app if needed and brings the open window to the front
rem (or opens one if none is open). The work is done by launcher.ps1 next to this file.
cd /d "%~dp0"
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launcher.ps1"
