@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Idea Dock - Renovacion Spotify y Discord

where node >nul 2>&1
if %errorlevel%==0 goto :start_helper

echo Error: No se encontro Node.js en el sistema.
echo Instala Node.js para usar el asistente de Spotify y Discord.
pause
goto :end

:start_helper
node "pc-agent\token-helper.js"
if errorlevel 1 pause

:end
