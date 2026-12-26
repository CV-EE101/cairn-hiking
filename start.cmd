@echo off
rem Double-click to run the app on this computer.
cd /d "%~dp0app"
if not exist node_modules call npm install
if not exist build call npm run build
start "" http://localhost:4173
call npm run preview -- --port 4173
pause
