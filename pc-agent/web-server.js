'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT) || 8080;
const LOCAL_URL = `http://localhost:${PORT}`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function openLocalBrowser(url) {
  if (process.env.NO_OPEN === '1') return;
  execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
}

const server = http.createServer((req, res) => {
  let raw = '/';
  try {
    raw = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const reqPath = raw === '/' ? '/index.html' : raw;
  const file = path.resolve(ROOT, `.${reqPath}`);
  const rel = path.relative(ROOT, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`El puerto ${PORT} ya esta en uso. Abriendo ${LOCAL_URL}`);
    openLocalBrowser(LOCAL_URL);
    process.exit(0);
  }
  console.error(err.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('==============================================');
  console.log('  Idea Dock - Servidor Web local/Wi-Fi');
  console.log('==============================================');
  console.log(`  Local (PC): ${LOCAL_URL}`);
  const nets = os.networkInterfaces();
  for (const [iface, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        console.log(`  Movil (Wi-Fi / ${iface}): http://${addr.address}:${PORT}`);
      }
    }
  }
  console.log('  Pulsa Ctrl+C o cierra esta ventana para detener.');
  console.log('==============================================');
  openLocalBrowser(LOCAL_URL);
});
