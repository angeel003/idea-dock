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
node --max-old-space-size=64 -e "const http=require('http'),fs=require('fs'),path=require('path'),{exec}=require('child_process');const root=process.cwd(),port=Number(process.env.PORT)||8080,url='http://localhost:'+port;const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8'};const srv=http.createServer((req,res)=>{let raw='/';try{raw=decodeURIComponent((req.url||'/').split('?')[0]);}catch{res.writeHead(400);res.end('Bad Request');return;}const reqPath=raw==='/'?'/index.html':raw;const file=path.resolve(root,'.'+reqPath);const rel=path.relative(root,file);if(rel.startsWith('..')||path.isAbsolute(rel)){res.writeHead(403);res.end('Forbidden');return;}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');return;}const ext=path.extname(file).toLowerCase();res.writeHead(200,{'Content-Type':mime[ext]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);});});srv.on('error',err=>{if(err.code==='EADDRINUSE'){console.log('El puerto '+port+' ya esta en uso. Abriendo '+url);if(process.env.NO_OPEN!=='1')exec('cmd /c start '+url);process.exit(0);}console.error(err.message);process.exit(1);});srv.listen(port,'127.0.0.1',()=>{console.log('Idea Dock listo en '+url);if(process.env.NO_OPEN!=='1')exec('cmd /c start '+url);});"
goto :end

:run_python
echo Iniciando Idea Dock con Python en %URL% ...
if not "%NO_OPEN%"=="1" start "" "%URL%"
python -m http.server %PORT% --bind 127.0.0.1
goto :end

:run_py
echo Iniciando Idea Dock con Python Launcher en %URL% ...
if not "%NO_OPEN%"=="1" start "" "%URL%"
py -m http.server %PORT% --bind 127.0.0.1
goto :end

:end
