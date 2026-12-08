@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Idea Dock - Agente Remoto y PC

where node >nul 2>&1
if %errorlevel%==0 goto :start_remote

echo Error: No se encontro Node.js en el sistema.
echo Instala Node.js para iniciar Idea Dock.
pause
goto :end

:start_remote
node --max-old-space-size=64 "pc-agent\remote-launcher.js"
if errorlevel 1 pause

:end
