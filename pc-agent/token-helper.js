'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const readline = require('node:readline/promises');
const { DiscordBotClient, buildBotInviteUrl } = require('./discord-bot');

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

async function testBotLiveDirectly() {
  const bot = new DiscordBotClient();
  if (!bot.isConfigured()) {
    console.log('No hay Bot Token configurado.');
    return;
  }
  console.log('\nConectando directamente al Gateway de Discord (espera unos segundos)...');
  try {
    const ok = await bot.ensureConnected(6000);
    await new Promise((r) => setTimeout(r, 1200));
    const s = bot.getStatus();
    console.log(`Conectado al Gateway:  ${ok ? 'Sí' : 'No'}`);
    console.log(`Bot conectado como:    ${s.botTag || '(desconocido)'}`);
    console.log(`Servidores con el bot: ${s.guildsCount}`);
    console.log(`Canales de voz vistos: ${s.voiceChannels?.length || 0}`);
    console.log(`En llamada ahora:      ${s.inCall ? `Sí -> ${s.guild?.name || ''} / #${s.channel?.name || ''}` : 'No'}`);
    if (s.inCall && s.participants?.length) {
      console.log(`Participantes (${s.participants.length}):   ${s.participants.map((p) => p.username).join(', ')}`);
    }
    if (s.lastError) console.log(`Aviso:                 ${s.lastError}`);
  } finally {
    bot.close();
  }
  console.log('');
}

async function showStatus() {
  const store = readAuthStore();
  console.log('\n--- Estado actual ---');
  console.log(`Archivo local (.discord-auth.json): ${fs.existsSync(AUTH_FILE) ? 'Presente' : 'Aún no creado'}`);
  console.log(`Discord Client ID:     ${store.clientId ? maskSecret(store.clientId) : '(no configurado)'}`);
  console.log(`Discord Bot Token:     ${maskSecret(store.botToken)}`);
  console.log(`Discord User ID:       ${store.userId || '(auto-detectar usuario en voz)'}`);
  console.log(`Client Secret (RPC):   ${maskSecret(store.clientSecret)}`);

  const live = await fetchJson(`${PHONEBOX_BASE}/discord/status`, {}, 5000);
  if (live.ok) {
    const s = live.data;
    console.log(`App Dock PC (8765):    ACTIVO`);
    console.log(`Modo Discord activo:   ${s.mode === 'bot' ? 'Bot Gateway' : 'RPC local'}`);
    console.log(`Discord Desktop:       ${s.running ? 'Abierto' : 'Cerrado'}`);
    console.log(`Bot/RPC conectado:     ${s.rpcConnected ? 'Sí' : 'No'} / ${s.authorized ? 'Autorizado' : 'Sin autorizar'}`);
    if (s.botTag) console.log(`Bot conectado:         ${s.botTag} (${s.guildsCount || 0} servidores)`);
    console.log(`En llamada:            ${s.inCall ? `Sí (${s.guild?.name || ''} · ${s.channel?.name || 'Canal'})` : 'No'}`);
    if (s.inCall && Array.isArray(s.participants) && s.participants.length) {
      console.log(`Participantes:         ${s.participants.map((p) => p.username).join(', ')}`);
    }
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
  console.log('--- Discord (Modo Bot Gateway · Sin aprobación RPC) ---');
  console.log(`  Portal:       ${DISCORD_APPS_URL}`);
  console.log('  1) En tu App -> pestaña "Bot" -> Reset Token y copia el Bot Token.');
  console.log('  2) Activa "Server Members Intent" (y guarda cambios).');
  console.log('  3) Invita el bot a tu servidor usando la opción 5 de este menú.');
  console.log('  4) Configura el Bot Token con la opción 4 de este menú para probarlo en vivo.');
  console.log('=========================================\n');
}

async function configureDiscordBotInteractive(rl) {
  const store = readAuthStore();
  console.log('\n--- Configurar y probar Discord Bot Gateway ---');
  console.log(`Actual Client ID:  ${store.clientId || '(vacío)'}`);
  console.log(`Actual Bot Token:  ${maskSecret(store.botToken)}`);
  console.log(`Actual User ID:    ${store.userId || '(auto-detectar)'}`);
  console.log('(Pulsa Enter para mantener el valor actual)\n');

  const clientIdInput = (await rl.question('Discord Application / Client ID: ')).trim();
  const botTokenInput = (await rl.question('Discord Bot Token: ')).trim();
  const userIdInput = (await rl.question('Tu Discord User ID (opcional, Enter = auto-detectar): ')).trim();

  const next = {
    clientId: clientIdInput || store.clientId,
    botToken: botTokenInput || store.botToken,
    userId: userIdInput || store.userId
  };

  if (!next.botToken) {
    console.log('\nFalta el Bot Token. No se guardaron cambios.\n');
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
        botToken: next.botToken,
        userId: next.userId
      })
    },
    10000
  );

  if (res.ok && res.data?.mode === 'bot') {
    const s = res.data;
    console.log('App Dock PC actualizado al instante:');
    console.log(`  Bot conectado:    ${s.authorized ? `Sí (${s.botTag || 'OK'})` : 'No'}`);
    console.log(`  Servidores:       ${s.guildsCount || 0}`);
    console.log(`  Canales de voz:   ${s.voiceChannels?.length || 0}`);
    console.log(`  En llamada ahora: ${s.inCall ? `Sí (${s.channel?.name || ''})` : 'No'}`);
    if (s.lastError) console.log(`  Aviso:            ${s.lastError}`);
    console.log('');
    return;
  }

  console.log('El agente corriendo aún no usa Bot Gateway o está apagado; probando conexión directa...');
  await testBotLiveDirectly();
}

async function openBotInviteInteractive(rl) {
  const store = readAuthStore();
  let clientId = store.clientId;
  if (!clientId) {
    clientId = (await rl.question('\nPega tu Discord Application / Client ID: ')).trim();
    if (clientId) {
      writeAuthStore({ clientId });
    }
  }
  if (!clientId) {
    console.log('Falta el Client ID.\n');
    return;
  }
  const inviteUrl = buildBotInviteUrl(clientId);
  console.log(`\nAbriendo enlace para invitar el Bot a tu servidor:\n  ${inviteUrl}\n`);
  openBrowser(inviteUrl);
}

async function main() {
  if (process.argv.includes('--status')) {
    await showStatus();
    return;
  }
  if (process.argv.includes('--test-bot')) {
    await testBotLiveDirectly();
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
      console.log('3. Abrir Discord Developer Portal (Bot)');
      console.log('4. Configurar y probar Discord Bot Token');
      console.log('5. Invitar tu Bot de Discord a tu servidor');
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
          ? `${DISCORD_APPS_URL}/${encodeURIComponent(store.clientId)}/bot`
          : DISCORD_APPS_URL;
        console.log(`\nAbriendo ${url} ...\n`);
        openBrowser(url);
      } else if (choice === '4') {
        await configureDiscordBotInteractive(rl);
      } else if (choice === '5') {
        await openBotInviteInteractive(rl);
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
