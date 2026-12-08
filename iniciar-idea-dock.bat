@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not defined PORT set "PORT=8080"
set "URL=http://localhost:%PORT%"

title Idea Dock - Servidor Local

where node >nul 2>&1
if %errorlevel%==0 goto :run_node

where python >nul 2>&1
if %errorlevel%==0 goto :run_python

where py >nul 2>&1
if %errorlevel%==0 goto :run_py

echo Error: No se encontro Node.js ni Python en el sistema.
echo Instala Node.js o Python para iniciar el servidor local.
pause
goto :end

:run_node
echo Iniciando Idea Dock con Node.js en %URL% ...
echo Pulsa Ctrl+C o cierra esta ventana para detener el servidor.
node --max-old-space-size=64 "pc-agent\web-server.js"
goto :end

:run_python
echo Iniciando Idea Dock con Python en %URL% ...
if not "%NO_OPEN%"=="1" start "" "%URL%"
python -m http.server %PORT% --bind 0.0.0.0
goto :end

:run_py
echo Iniciando Idea Dock con Python Launcher en %URL% ...
if not "%NO_OPEN%"=="1" start "" "%URL%"
py -m http.server %PORT% --bind 0.0.0.0
goto :end

:end
