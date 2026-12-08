'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { execFile, spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const AGENT_SCRIPT = path.join(__dirname, 'phonebox-agent.js');
const WEB_SERVER_SCRIPT = path.join(__dirname, 'web-server.js');
const CONFIG_FILE = path.join(__dirname, '.remote-config.json');
const PHONEBOX_PORT = Number(process.env.PHONEBOX_PORT) || 8765;

const children = new Set();

function loadOrCreateConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      const token = String(parsed?.phoneboxToken || '').trim() || crypto.randomBytes(18).toString('base64url');
      const pagesUrl = String(parsed?.githubPagesUrl || '').trim();
      const next = { phoneboxToken: token, githubPagesUrl: pagesUrl };
      if (token !== parsed?.phoneboxToken) {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
      }
      return next;
    }
  } catch {
    // Re-create below
  }
  const initial = {
    phoneboxToken: crypto.randomBytes(18).toString('base64url'),
    githubPagesUrl: ''
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(initial, null, 2), 'utf8');
  return initial;
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function findExecutable(candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function resolveWhere(name) {
  return new Promise((resolve) => {
    execFile('where.exe', [name], { windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const first = stdout.split(/\r?\n/).find((l) => l.trim());
      resolve(first ? first.trim() : null);
    });
  });
}

async function detectTunnels() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const tsFromPath = await resolveWhere('tailscale');
  const tailscaleBin =
    tsFromPath ||
    findExecutable([
      path.join(programFiles, 'Tailscale', 'tailscale.exe'),
      path.join(programFilesX86, 'Tailscale', 'tailscale.exe')
    ]);

  const cfFromPath = await resolveWhere('cloudflared');
  const cloudflaredBin =
    cfFromPath ||
    findExecutable([
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
      path.join(programFiles, 'cloudflared', 'cloudflared.exe'),
      path.join(programFilesX86, 'cloudflared', 'cloudflared.exe')
    ]);

  return { tailscaleBin, cloudflaredBin };
}

function isPortListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port, host });
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(val);
    };
    sock.setTimeout(400);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

function execText(bin, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim()
      });
    });
  });
}

function spawnManaged(bin, args, env = process.env, inheritOutput = true) {
  const child = spawn(bin, args, {
    cwd: ROOT,
    env,
    stdio: inheritOutput ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    windowsHide: false
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

function shutdownAll() {
  for (const ch of children) {
    try {
      ch.kill();
    } catch {
      // Ignore
    }
  }
}

process.on('SIGINT', () => {
  shutdownAll();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdownAll();
  process.exit(0);
});

async function ensurePhoneBoxStarted(token) {
  const alreadyUp = await isPortListening(PHONEBOX_PORT);
  if (alreadyUp) {
    console.log('');
    console.log(`[AVISO] El puerto ${PHONEBOX_PORT} ya estaba abierto por otro App Dock PC.`);
    console.log('        Si esa ventana anterior no tenia token, cierrala para usar token.');
    return;
  }

  const env = { ...process.env, PHONEBOX_TOKEN: token };
  spawnManaged(process.execPath, ['--max-old-space-size=64', AGENT_SCRIPT], env, true);
}

function printRemoteBanner(httpsUrl, cfg, isFixed) {
  const basePages = cfg.githubPagesUrl ? cfg.githubPagesUrl.replace(/\/+$/, '') + '/' : 'https://TU-USUARIO.github.io/TU-REPO/';
  const quickLink = `${basePages}#pb_url=${encodeURIComponent(httpsUrl)}&pb_token=${encodeURIComponent(cfg.phoneboxToken)}`;

  console.log('');
  console.log('==============================================================');
  console.log(`  APP DOCK PC REMOTO ACTIVO (${isFixed ? 'URL FIJA HTTPS' : 'TUNEL TEMPORAL HTTPS'})`);
  console.log('==============================================================');
  console.log(`  URL HTTPS de App Dock PC : ${httpsUrl}`);
  console.log(`  Token de seguridad       : ${cfg.phoneboxToken}`);
  console.log('');
  console.log('  En tu iPhone (GitHub Pages -> Ajustes -> Conexion con tu PC):');
  console.log('   1) Activa "Activar conexion con App Dock PC"');
  console.log('   2) Pega la URL HTTPS y el Token de arriba, y pulsa Guardar.');
  console.log('');
  console.log('  O abre este enlace de configuracion en 1 toque:');
  console.log(`  ${quickLink}`);
  console.log('');
  console.log('  Deja esta ventana abierta mientras uses el dock. Ctrl+C para cerrar.');
  console.log('==============================================================');
  console.log('');
}

async function runWithTailscale(tailscaleBin, cfg) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const st = await execText(tailscaleBin, ['status', '--json']);
      let parsed = null;
      try {
        parsed = JSON.parse(st.stdout);
      } catch {
        parsed = null;
      }

      if (st.ok && parsed?.BackendState === 'Running' && parsed?.Self?.DNSName) {
        const dnsName = String(parsed.Self.DNSName).replace(/\.$/, '');
        const serveRes = await execText(tailscaleBin, ['serve', '--bg', String(PHONEBOX_PORT)], 8000);
        if (!serveRes.ok) {
          console.log('[Tailscale] Aviso al activar tailscale serve:', serveRes.stderr || serveRes.stdout);
          console.log('            Si pide habilitar Serve en tu tailnet, abre el enlace que muestra Tailscale arriba.');
        }
        await ensurePhoneBoxStarted(cfg.phoneboxToken);
        printRemoteBanner(`https://${dnsName}`, cfg, true);
        // Mantener el proceso vivo mientras PhoneBox siga abierto
        setInterval(() => {}, 60000);
        return;
      }

      console.log('');
      console.log('[Tailscale] Tailscale esta instalado pero aun no has iniciado sesion.');
      console.log('            Haz clic en el icono de Tailscale junto al reloj de Windows e inicia sesion.');
      console.log('            (Instala tambien Tailscale en tu iPhone con la misma cuenta).');
      const ans = (await rl.question('\nPulsa Enter cuando este conectado (o escribe Q para salir): ')).trim().toLowerCase();
      if (ans === 'q') return;
    }
  } finally {
    rl.close();
  }
}

async function runWithCloudflared(cloudflaredBin, cfg) {
  await ensurePhoneBoxStarted(cfg.phoneboxToken);
  console.log('[Cloudflare Tunnel] Generando URL HTTPS publica segura...');

  const cf = spawnManaged(
    cloudflaredBin,
    ['tunnel', '--url', `http://127.0.0.1:${PHONEBOX_PORT}`, '--no-autoupdate'],
    process.env,
    false
  );

  let printed = false;
  const handleOut = (chunk) => {
    const txt = chunk.toString('utf8');
    const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(txt);
    if (match && !printed) {
      printed = true;
      printRemoteBanner(match[0], cfg, false);
    }
  };

  cf.stdout.on('data', handleOut);
  cf.stderr.on('data', handleOut);
  cf.on('exit', (code) => {
    console.log(`[Cloudflare Tunnel] Cerrado (codigo ${code ?? 0}).`);
  });
}

function runWingetInstall(id) {
  return new Promise((resolve) => {
    console.log(`\nInstalando ${id} con winget...\n`);
    const ch = spawn('winget', ['install', '-e', '--id', id, '--accept-package-agreements', '--accept-source-agreements'], {
      stdio: 'inherit'
    });
    ch.on('exit', (code) => resolve(code === 0));
    ch.on('error', () => resolve(false));
  });
}

async function promptGithubPagesUrl(rl, cfg) {
  if (cfg.githubPagesUrl) return cfg;
  console.log('\nOpcional: pega tu URL de GitHub Pages para generar el enlace directo en 1 toque');
  console.log('(ejemplo: https://tuusuario.github.io/idea-dock/ o Enter para omitir)');
  const input = (await rl.question('URL de GitHub Pages: ')).trim();
  if (input && /^https?:\/\//i.test(input)) {
    const next = { ...cfg, githubPagesUrl: input };
    saveConfig(next);
    return next;
  }
  return cfg;
}

async function main() {
  const { tailscaleBin, cloudflaredBin } = await detectTunnels();

  if (process.argv.includes('--check')) {
    console.log('=== Remote Launcher Check ===');
    console.log(`Config (.remote-config.json): ${fs.existsSync(CONFIG_FILE) ? 'Presente' : 'Se creara al iniciar'}`);
    console.log(`Tailscale:  ${tailscaleBin || 'No instalado'}`);
    console.log(`Cloudflared:${cloudflaredBin || 'No instalado'}`);
    return;
  }

  let cfg = loadOrCreateConfig();

  if (tailscaleBin) {
    await runWithTailscale(tailscaleBin, cfg);
    return;
  }

  if (cloudflaredBin) {
    await runWithCloudflared(cloudflaredBin, cfg);
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('==============================================================');
    console.log('  Idea Dock · Configuracion inicial para GitHub Pages remoto');
    console.log('==============================================================');
    console.log('GitHub Pages usa HTTPS, asi que para hablar con tu PC desde');
    console.log('cualquier sitio necesitas uno de estos tuneles HTTPS gratuitos:');
    console.log('');
    console.log('  1. Instalar Tailscale (RECOMENDADO)');
    console.log('     -> URL HTTPS fija para siempre (solo configuras el iPhone 1 vez)');
    console.log('     -> Solo tus dispositivos acceden al PC');
    console.log('');
    console.log('  2. Instalar Cloudflare Tunnel (cloudflared)');
    console.log('     -> Sin instalar nada en el iPhone (URL nueva cada vez que abres)');
    console.log('');
    console.log('  3. Iniciar solo modo Wi-Fi local (puertos 8080 + 8765)');
    console.log('  0. Salir');

    const choice = (await rl.question('\nElige una opcion [1/2/3/0]: ')).trim();

    if (choice === '1') {
      cfg = await promptGithubPagesUrl(rl, cfg);
      const ok = await runWingetInstall('Tailscale.Tailscale');
      if (!ok) {
        console.log('\nNo se pudo instalar automaticamente. Descargalo desde https://tailscale.com/download');
        return;
      }
      const detected = await detectTunnels();
      if (detected.tailscaleBin) {
        rl.close();
        await runWithTailscale(detected.tailscaleBin, cfg);
      } else {
        console.log('\nTailscale instalado. Cierra y vuelve a abrir "Iniciar Idea Dock.bat" desde el Escritorio.');
      }
    } else if (choice === '2') {
      cfg = await promptGithubPagesUrl(rl, cfg);
      const ok = await runWingetInstall('Cloudflare.cloudflared');
      if (!ok) {
        console.log('\nNo se pudo instalar automaticamente. Descarga cloudflared desde GitHub.');
        return;
      }
      const detected = await detectTunnels();
      if (detected.cloudflaredBin) {
        rl.close();
        await runWithCloudflared(detected.cloudflaredBin, cfg);
      } else {
        console.log('\ncloudflared instalado. Cierra y vuelve a abrir "Iniciar Idea Dock.bat".');
      }
    } else if (choice === '3') {
      await ensurePhoneBoxStarted('');
      const webUp = await isPortListening(8080);
      if (!webUp) {
        spawnManaged(process.execPath, ['--max-old-space-size=64', WEB_SERVER_SCRIPT], process.env, true);
      }
      console.log('\nModo Wi-Fi local activo. Deja esta ventana abierta. Ctrl+C para cerrar.');
      setInterval(() => {}, 60000);
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('[Error]', err.message);
  process.exit(1);
});
