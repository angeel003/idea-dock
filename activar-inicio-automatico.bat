@echo off
chcp 65001 >nul
cd /d "%~dp0"
title App Dock PC - Inicio automatico con Windows

set "STARTUP_LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\App Dock PC.lnk"
set "VBS_PATH=%~dp0pc-agent\start-hidden.vbs"
set "ROOT_DIR=%~dp0"

:menu
cls
echo ============================================================
echo   App Dock PC - Inicio automatico silencioso (Windows)
echo ============================================================
if exist "%STARTUP_LNK%" (
  echo   Estado actual: ACTIVADO ^(icono en la bandeja al iniciar Windows^)
) else (
  echo   Estado actual: DESACTIVADO
)
echo.
echo   Modo reposo activo: ~35 MB RAM y 0%% CPU hasta que abras
echo   Idea Dock desde tu movil. Sin ventana negra ^(icono junto al reloj^).
echo ============================================================
echo   1. Activar inicio automatico en bandeja con Windows
echo   2. Desactivar inicio automatico
echo   3. Arrancar ahora en la bandeja del sistema ^(sin ventana negra^)
echo   0. Salir
echo.
set /p "OPT=Elige una opcion [1/2/3/0]: "

if "%OPT%"=="1" goto :enable
if "%OPT%"=="2" goto :disable
if "%OPT%"=="3" goto :run_now
if "%OPT%"=="0" goto :end
goto :menu

:enable
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('%STARTUP_LNK%'); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = '\"%VBS_PATH%\"'; $sc.WorkingDirectory = '%ROOT_DIR%'; $sc.Description = 'App Dock PC en segundo plano (Wake-on-Mobile)'; $sc.Save()"
where tailscale >nul 2>&1
if %errorlevel%==0 tailscale serve --bg 8765 >nul 2>&1
echo.
echo [OK] Activado. Windows iniciara App Dock PC oculto al arrancar.
echo.
set /p "RUNNOW=Quieres arrancarlo ya en segundo plano? [S/N]: "
if /i "%RUNNOW%"=="S" goto :run_now
pause
goto :menu

:disable
if exist "%STARTUP_LNK%" del /f /q "%STARTUP_LNK%"
echo.
echo [OK] Inicio automatico desactivado.
echo.
pause
goto :menu

:run_now
wscript.exe "%VBS_PATH%"
echo.
echo [OK] App Dock PC iniciado oculto en segundo plano.
echo      ^(Si ya habia una ventana vieja abierta en el puerto 8765,
echo       cierrala antes de abrir esta version oculta.^)
echo.
pause
goto :end

:end
