@echo off
chcp 65001 >nul
cd /d "%~dp0"
title App Dock PC Agent - Monitor PC para Idea Dock

where node >nul 2>&1
if %errorlevel%==0 goto :start_agent

echo Error: No se encontro Node.js en el sistema.
echo Instala Node.js para ejecutar App Dock PC Agent.
pause
goto :end

:start_agent
node --max-old-space-size=64 "pc-agent\phonebox-agent.js"
if errorlevel 1 pause

:end
