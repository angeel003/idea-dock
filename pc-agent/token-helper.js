'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const readline = require('node:readline/promises');

const AUTH_FILE = path.join(__dirname, '.discord-auth.json');
const REMOTE_CONFIG_FILE = path.join(__dirname, '.remote-config.json');
const PHONEBOX_BASE = 'http://127.0.0.1:8765';
const FALLBACK_IDEADOCK_URL = 'http://localhost:8080/';
const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard';
const DISCORD_APPS_URL = 'https://discord.com/developers/applications';

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '(no configurado)';
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}

function readRemoteConfig() {
  try {
    if (!fs.existsSync(REMOTE_CONFIG_FILE)) {
      return { phoneboxToken: '', githubPagesUrl: '' };
    }
    const raw = JSON.parse(fs.readFileSync(REMOTE_CONFIG_FILE, 'utf8'));
    return {
      phoneboxToken: String(raw?.phoneboxToken || '').trim(),
      githubPagesUrl: String(raw?.githubPagesUrl || '').trim()
    };
  } catch {
    return { phoneboxToken: '', githubPagesUrl: '' };
  }
}

function readAuthStore() {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return {
        clientId: '',
        clientSecret: '',
        redirectUri: 'http://localhost',
        tokens: null,
        botToken: '',
        userId: ''
      };
    }
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    return {
      ...raw,
      clientId: String(raw?.clientId || '').trim(),
      clientSecret: String(raw?.clientSecret || '').trim(),
      redirectUri: String(raw?.redirectUri || 'http://localhost').trim(),
      tokens: raw?.tokens || null,
      botToken: String(raw?.botToken || '').trim(),
      userId: String(raw?.userId || '').trim()
    };
  } catch {
    return {
      clientId: '',
      clientSecret: '',
      redirectUri: 'http://localhost',
      tokens: null,
      botToken: '',
      userId: ''
    };
  }
}

function writeAuthStore(data) {
  const current = readAuthStore();
  fs.writeFileSync(AUTH_FILE, JSON.stringify({ ...current, ...data }, null, 2), 'utf8');
}

function openBrowser(url) {
  if (!/^https?:\/\//i.test(url)) return;
  execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
}

async function fetchJson(url, options = {}, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const { phoneboxToken } = readRemoteConfig();
  const headers = { ...(options.headers || {}) };
  if (phoneboxToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${phoneboxToken}`;
  }
  try {
    const res = await fetch(url, { ...options, headers, signal: controller.signal });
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
  console.log(`Token RPC guardado:    ${store.tokens?.access_token ? 'Sí' : 'No'} | refresh_token: ${store.tokens?.refresh_token ? 'Sí' : 'No'}`);

  const live = await fetchJson(`${PHONEBOX_BASE}/discord/status`, {}, 5000);
  if (live.ok) {
    const s = live.data;
    console.log('App Dock PC (8765):    ACTIVO');
    console.log(`Discord Desktop:       ${s.running ? 'Abierto' : 'Cerrado'}`);
    console.log(`RPC conectado/auth:    ${s.rpcConnected ? 'Sí' : 'No'} / ${s.authorized ? 'Autorizado' : 'Sin autorizar'}`);
    console.log(`En llamada:            ${s.inCall ? `Sí (${s.channel?.name || 'Canal'})` : 'No'}`);
    if (s.lastError) console.log(`Último aviso Discord:  ${s.lastError}`);
  } else {
    console.log(`App Dock PC (8765):    No detectado o token distinto (HTTP ${live.status || 0}).`);
  }
  console.log('---------------------\n');
}

function showInstructions() {
  const remote = readRemoteConfig();
  const webUrl = remote.githubPagesUrl || FALLBACK_IDEADOCK_URL;
  console.log('\n=== Instrucciones rápidas ===');
  console.log('--- Spotify (PKCE sin Client Secret) ---');
  console.log(`  Portal:       ${SPOTIFY_DASHBOARD_URL}`);
  console.log(`  Redirect URI: ${webUrl}`);
  console.log('  Pega tu SPOTIFY_CLIENT_ID en Ajustes -> Spotify -> Guardar -> Música -> Conectar Spotify.');
  console.log('');
  console.log('--- Discord (RPC local · Sin bot) ---');
  console.log(`  Portal:       ${DISCORD_APPS_URL}`);
  console.log('  1) En OAuth2 -> Redirects añade EXACTAMENTE: http://localhost');
  console.log('  2) Pulsa Reset Secret para ver tu Client Secret.');
  console.log('  3) Abre Discord Desktop en este PC y usa la opción 4 de este menú.');
  console.log('=========================================\n');
}

async function configureDiscordRpcInteractive(rl) {
  const store = readAuthStore();
  console.log('\n--- Configurar Discord RPC local (sin bot) ---');
  console.log(`Actual Client ID:     ${store.clientId ? maskSecret(store.clientId) : '(vacío)'}`);
  console.log(`Actual Client Secret: ${maskSecret(store.clientSecret)}`);
  console.log('(Pulsa Enter para mantener el valor actual)\n');

  const idInput = (await rl.question('Discord Client ID: ')).trim();
  const secretInput = (await rl.question('Discord Client Secret: ')).trim();

  const nextClientId = idInput || store.clientId;
  const nextClientSecret = secretInput || store.clientSecret;

  if (!nextClientId) {
    console.log('\nFalta el Client ID. No se guardaron cambios.\n');
    return;
  }

  writeAuthStore({
    clientId: nextClientId,
    clientSecret: nextClientSecret,
    redirectUri: 'http://localhost',
    botToken: '',
    tokens: idInput && idInput !== store.clientId ? null : store.tokens
  });
  console.log('\nGuardado en pc-agent/.discord-auth.json (ignorado por Git).');

  const res = await fetchJson(
    `${PHONEBOX_BASE}/discord/config`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: nextClientId,
        clientSecret: nextClientSecret,
        forceRenew: true
      })
    },
    35000
  );

  if (res.ok) {
    const s = res.data;
    console.log('\nResultado de conexión Discord RPC:');
    console.log(`  RPC conectado:  ${s.rpcConnected ? 'Sí' : 'No'}`);
    console.log(`  Autorizado:     ${s.authorized ? 'Sí' : 'No'}`);
    console.log(`  En llamada:     ${s.inCall ? `Sí (${s.channel?.name || 'Canal'})` : 'No'}`);
    if (s.lastError) console.log(`  Aviso Discord:  ${s.lastError}`);
    console.log('');
  } else {
    console.log(`App Dock PC no está corriendo ahora o devolvió HTTP ${res.status || 0}. Inícialo primero.\n`);
  }
}

async function forceRenewDiscordRpc() {
  console.log('\nProbando / renovando autorización de Discord RPC...');
  const store = readAuthStore();
  if (!store.clientId) {
    console.log('No hay Discord Client ID guardado todavía. Usa primero la opción 4.\n');
    return;
  }

  writeAuthStore({ botToken: '' });

  const res = await fetchJson(
    `${PHONEBOX_BASE}/discord/config`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: store.clientId,
        clientSecret: store.clientSecret,
        forceRenew: true
      })
    },
    35000
  );

  if (res.ok) {
    const s = res.data;
    console.log(`  RPC conectado:  ${s.rpcConnected ? 'Sí' : 'No'}`);
    console.log(`  Autorizado:     ${s.authorized ? 'Sí' : 'No'}`);
    console.log(`  En llamada:     ${s.inCall ? `Sí (${s.channel?.name || 'Canal'})` : 'No'}`);
    if (s.lastError) console.log(`  Aviso Discord:  ${s.lastError}`);
    console.log('');
    return;
  }

  writeAuthStore({ tokens: null, botToken: '' });
  console.log('Tokens limpiados en pc-agent/.discord-auth.json. Asegúrate de tener App Dock PC activo.\n');
}

async function main() {
  if (process.argv.includes('--status')) {
    await showStatus();
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('====================================================');
    console.log('  Idea Dock · Configuración y Prueba Spotify/Discord');
    console.log('====================================================');

    while (true) {
      console.log('1. Ver instrucciones rápidas');
      console.log('2. Abrir Spotify Developer Dashboard');
      console.log('3. Abrir Discord Developer Portal (OAuth2)');
      console.log('4. Configurar Discord RPC local (sin bot: Client ID y Secret)');
      console.log('5. Forzar renovación / probar autorización Discord RPC');
      console.log('6. Abrir Idea Dock para conectar Spotify');
      console.log('7. Comprobar estado actual en vivo');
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
        await configureDiscordRpcInteractive(rl);
      } else if (choice === '5') {
        await forceRenewDiscordRpc();
      } else if (choice === '6') {
        const remote = readRemoteConfig();
        const webUrl = remote.githubPagesUrl || FALLBACK_IDEADOCK_URL;
        console.log(`\nAbriendo ${webUrl} ...`);
        console.log('En Idea Dock: Ajustes -> Spotify -> pega SPOTIFY_CLIENT_ID -> Guardar -> Música -> Conectar Spotify.\n');
        openBrowser(webUrl);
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
