@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Idea Dock - Sincronizar configuracion entre dispositivos

where node >nul 2>&1
if %errorlevel%==0 goto :run_sync

echo Error: No se encontro Node.js en el sistema.
pause
goto :end

:run_sync
node "pc-agent\sync-vault.js"
pause

:end
