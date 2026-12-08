'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const readline = require('node:readline/promises');

const AUTH_FILE = path.join(__dirname, '.discord-auth.json');
const PHONEBOX_BASE = 'http://127.0.0.1:8765';
const IDEADOCK_URL = 'http://localhost:8080/';
const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard';
const DISCORD_APPS_URL = 'https://discord.com/developers/applications';

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '(no configurado)';
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}

function readAuthStore() {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return { clientId: '', clientSecret: '', redirectUri: 'http://localhost', tokens: null };
    }
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    return {
      clientId: String(raw?.clientId || '').trim(),
      clientSecret: String(raw?.clientSecret || '').trim(),
      redirectUri: String(raw?.redirectUri || 'http://localhost').trim(),
      tokens: raw?.tokens || null
    };
  } catch {
    return { clientId: '', clientSecret: '', redirectUri: 'http://localhost', tokens: null };
  }
}

function writeAuthStore(data) {
  fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function openBrowser(url) {
  if (!/^https?:\/\//i.test(url)) return;
  execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
}

async function fetchJson(url, options = {}, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err.name === 'AbortError' ? 'Timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function showStatus() {
  const store = readAuthStore();
  console.log('\n--- Estado actual ---');
  console.log(`Archivo local (.discord-auth.json): ${fs.existsSync(AUTH_FILE) ? 'Presente' : 'Aún no creado'}`);
  console.log(`Discord Client ID:     ${store.clientId ? maskSecret(store.clientId) : '(no configurado)'}`);
  console.log(`Discord Client Secret: ${maskSecret(store.clientSecret)}`);
  console.log(`Redirect URI Discord:  ${store.redirectUri}`);
  console.log(`Token Discord guardado: ${store.tokens?.access_token ? 'Sí' : 'No'} | refresh_token: ${store.tokens?.refresh_token ? 'Sí' : 'No'}`);

  const live = await fetchJson(`${PHONEBOX_BASE}/discord/status`, {}, 1500);
  if (live.ok) {
    const s = live.data;
    console.log(`App Dock PC (8765):    ACTIVO`);
    console.log(`Discord Desktop:       ${s.running ? 'Abierto' : 'Cerrado'}`);
    console.log(`RPC conectado/auth:    ${s.rpcConnected ? 'Sí' : 'No'} / ${s.authorized ? 'Autorizado' : 'Sin autorizar'}`);
    console.log(`En llamada:            ${s.inCall ? `Sí (${s.channel?.name || 'Canal'})` : 'No'}`);
    if (s.lastError) console.log(`Último aviso RPC:      ${s.lastError}`);
  } else {
    console.log('App Dock PC (8765):    No detectado o apagado (abre Iniciar Idea Dock.bat).');
  }
  console.log('---------------------\n');
}

function showInstructions() {
  console.log('\n=== Instrucciones rápidas y caducidad ===');
  console.log('1) Los Client ID y Client Secret NO caducan nunca.');
  console.log('2) Solo caducan los "access_token" temporales (~1h en Spotify, ~7d en Discord),');
  console.log('   y tanto Idea Dock (Spotify PKCE) como App Dock PC (Discord RPC) los renuevan solos');
  console.log('   automáticamente usando su refresh_token.');
  console.log('');
  console.log('--- Spotify (PKCE sin Client Secret) ---');
  console.log(`  Portal: ${SPOTIFY_DASHBOARD_URL}`);
  console.log(`  Redirect URIs recomendadas: ${IDEADOCK_URL}`);
  console.log('    (+ tu URL de GitHub Pages https://<usuario>.github.io/<repo>/ si la usas)');
  console.log('  Copia el Client ID -> Idea Dock -> Ajustes -> Spotify y Discord -> Guardar -> Conectar Spotify.');
  console.log('');
  console.log('--- Discord (Opción A · RPC local) ---');
  console.log(`  Portal: ${DISCORD_APPS_URL}`);
  console.log('  En OAuth2 -> Redirects añade EXACTAMENTE: http://localhost');
  console.log('  Pulsa Reset Secret para ver el Client Secret y pégalo junto al Client ID');
  console.log('  aquí (opción 4) o en Idea Dock -> Ajustes -> Guardar.');
  console.log('=========================================\n');
}

async function configureDiscordInteractive(rl) {
  const store = readAuthStore();
  console.log('\n--- Configurar / actualizar Discord RPC ---');
  console.log(`Actual Client ID:     ${store.clientId ? maskSecret(store.clientId) : '(vacío)'}`);
  console.log(`Actual Client Secret: ${maskSecret(store.clientSecret)}`);
  console.log('(Pulsa Enter para mantener el valor actual)\n');

  const idInput = (await rl.question('Nuevo Discord Client ID: ')).trim();
  const secretInput = (await rl.question('Nuevo Discord Client Secret: ')).trim();

  const next = {
    clientId: idInput || store.clientId,
    clientSecret: secretInput || store.clientSecret,
    redirectUri: 'http://localhost',
    tokens: idInput && idInput !== store.clientId ? null : store.tokens
  };

  if (!next.clientId) {
    console.log('\nFalta el Client ID. No se guardaron cambios.\n');
    return;
  }

  writeAuthStore(next);
  console.log('\nGuardado en pc-agent/.discord-auth.json (ignorado por Git).');

  const res = await fetchJson(
    `${PHONEBOX_BASE}/discord/config`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: next.clientId,
        clientSecret: next.clientSecret,
        forceRenew: true
      })
    },
    10000
  );

  if (res.ok) {
    console.log('App Dock PC aplicado al instante. Si Discord Desktop muestra una ventana emergente, pulsa Autorizar.');
    if (res.data?.lastError) console.log(`Aviso: ${res.data.lastError}`);
    console.log('');
  } else {
    console.log('App Dock PC no está corriendo ahora (o usa token). Inicia o reinicia Iniciar Idea Dock.bat para aplicar.\n');
  }
}

async function forceRenewDiscord() {
  console.log('\nRenovando autorización de Discord RPC...');
  const store = readAuthStore();
  if (!store.clientId) {
    console.log('No hay Discord Client ID guardado todavía. Usa primero la opción 4.\n');
    return;
  }

  const res = await fetchJson(
    `${PHONEBOX_BASE}/discord/config`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceRenew: true })
    },
    10000
  );

  if (res.ok) {
    console.log('Renovación lanzada en App Dock PC. Acepta el aviso en Discord Desktop si aparece.');
    if (res.data?.lastError) console.log(`Aviso: ${res.data.lastError}`);
    console.log('');
    return;
  }

  writeAuthStore({ ...store, tokens: null });
  console.log('Tokens limpiados en pc-agent/.discord-auth.json. Reinicia iniciar-phonebox-pc.bat para reautorizar.\n');
}

async function main() {
  if (process.argv.includes('--status')) {
    await showStatus();
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('====================================================');
    console.log('  Idea Dock · Renovación y enlaces Spotify / Discord');
    console.log('====================================================');

    while (true) {
      console.log('1. Ver instrucciones rápidas y qué caduca');
      console.log('2. Abrir Spotify Developer Dashboard');
      console.log('3. Abrir Discord Developer Portal (OAuth2)');
      console.log('4. Configurar / actualizar Discord Client ID y Secret');
      console.log('5. Forzar renovación de sesión Discord RPC');
      console.log('6. Abrir Idea Dock para conectar / renovar Spotify');
      console.log('7. Comprobar estado actual');
      console.log('0. Salir');

      const choice = (await rl.question('\nElige una opción [0-7]: ')).trim();

      if (choice === '0') {
        break;
      } else if (choice === '1') {
        showInstructions();
      } else if (choice === '2') {
        console.log(`\nAbriendo ${SPOTIFY_DASHBOARD_URL} ...\n`);
        openBrowser(SPOTIFY_DASHBOARD_URL);
      } else if (choice === '3') {
        const store = readAuthStore();
        const url = store.clientId
          ? `${DISCORD_APPS_URL}/${encodeURIComponent(store.clientId)}/oauth2`
          : DISCORD_APPS_URL;
        console.log(`\nAbriendo ${url} ...\n`);
        openBrowser(url);
      } else if (choice === '4') {
        await configureDiscordInteractive(rl);
      } else if (choice === '5') {
        await forceRenewDiscord();
      } else if (choice === '6') {
        console.log(`\nAbriendo ${IDEADOCK_URL} ...`);
        console.log('En Idea Dock: Ajustes -> Spotify y Discord -> pega SPOTIFY_CLIENT_ID -> Guardar -> Música -> Conectar Spotify.\n');
        openBrowser(IDEADOCK_URL);
      } else if (choice === '7') {
        await showStatus();
      } else {
        console.log('\nOpción no reconocida.\n');
      }
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
