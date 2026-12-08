'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { execFile } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const REMOTE_CONFIG_FILE = path.join(__dirname, '.remote-config.json');
const AUTH_CONFIG_FILE = path.join(ROOT, 'js', 'auth-config.js');
const VAULT_PBKDF2_ITERS = 200000;

function encryptVaultPayload(password, configObj) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(String(password), salt, VAULT_PBKDF2_ITERS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(configObj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return `v1.${salt.toString('base64')}.${iv.toString('base64')}.${encrypted.toString('base64')}`;
}

function hashLockPassword(salt, password) {
  return crypto.createHash('sha256').update(`${salt}:${password}`, 'utf8').digest('hex');
}

function readRemoteConfig() {
  try {
    if (!fs.existsSync(REMOTE_CONFIG_FILE)) return { phoneboxToken: '', githubPagesUrl: '' };
    const raw = JSON.parse(fs.readFileSync(REMOTE_CONFIG_FILE, 'utf8'));
    return {
      phoneboxToken: String(raw?.phoneboxToken || '').trim(),
      githubPagesUrl: String(raw?.githubPagesUrl || '').trim()
    };
  } catch {
    return { phoneboxToken: '', githubPagesUrl: '' };
  }
}

function readCurrentAuthConfig() {
  const out = { salt: 'ideadock-v1', lockHash: '' };
  try {
    const content = fs.readFileSync(AUTH_CONFIG_FILE, 'utf8');
    const mSalt = /PUBLIC_LOCK_SALT\s*=\s*'([^']*)'/.exec(content);
    const mHash = /PUBLIC_LOCK_HASH\s*=\s*'([^']*)'/.exec(content);
    if (mSalt?.[1]) out.salt = mSalt[1];
    if (mHash?.[1]) out.lockHash = mHash[1];
  } catch {
    // Usar defaults
  }
  return out;
}

function execPromise(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd: ROOT, windowsHide: true, timeout: 15000, ...opts }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim()
      });
    });
  });
}

async function detectTailscaleHttpsUrl() {
  const candidates = [
    'tailscale.exe',
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe')
  ];

  for (const bin of candidates) {
    const res = await execPromise(bin, ['status', '--json'], { timeout: 4000 });
    if (res.ok && res.stdout) {
      try {
        const parsed = JSON.parse(res.stdout);
        const dns = String(parsed?.Self?.DNSName || '').replace(/\.$/, '').trim();
        if (parsed?.BackendState === 'Running' && dns) {
          return `https://${dns}`;
        }
      } catch {
        // Seguir
      }
    }
  }
  return '';
}

function writeAuthConfig({ salt, lockHash, encryptedConfig }) {
  const content = [
    '/**',
    ' * Configuración pública de bloqueo y bóveda cifrada para GitHub Pages.',
    ' * Deja PUBLIC_LOCK_HASH vacío (\'\') si no deseas contraseña al abrir la app.',
    ' * PUBLIC_ENCRYPTED_CONFIG está cifrado con AES-256-GCM + PBKDF2 usando tu contraseña,',
    ' * por lo que nadie sin ella puede leer tu URL, token ni calendarios aunque vea el repositorio.',
    ' */',
    `export const PUBLIC_LOCK_SALT = '${salt}';`,
    `export const PUBLIC_LOCK_HASH = '${lockHash}';`,
    `export const PUBLIC_ENCRYPTED_CONFIG = '${encryptedConfig}';`,
    ''
  ].join('\n');

  fs.writeFileSync(AUTH_CONFIG_FILE, content, 'utf8');
}

async function runCli() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('==============================================================');
    console.log('  Idea Dock · Sincronizar configuracion en todos los dispositivos');
    console.log('==============================================================');
    console.log('Cifra tu URL, Token, Spotify y calendarios con tu contraseña');
    console.log('(AES-256-GCM) para que al iniciar sesion en PC, iPhone o POCO');
    console.log('quede todo configurado automaticamente.\n');

    const remote = readRemoteConfig();
    const detectedTsUrl = await detectTailscaleHttpsUrl();
    const currentAuth = readCurrentAuthConfig();

    const defaultUrl = detectedTsUrl || '';
    const urlPrompt = defaultUrl
      ? `URL HTTPS de App Dock PC [${defaultUrl}]: `
      : 'URL HTTPS de App Dock PC (ej. https://tu-pc.ts.net): ';
    const urlInput = (await rl.question(urlPrompt)).trim();
    const pbUrl = (urlInput || defaultUrl).replace(/\/+$/, '');

    const tokPrompt = remote.phoneboxToken
      ? `Token de seguridad [mantener ****${remote.phoneboxToken.slice(-4)}]: `
      : 'Token de seguridad (PHONEBOX_TOKEN): ';
    const tokInput = (await rl.question(tokPrompt)).trim();
    const pbToken = tokInput || remote.phoneboxToken;

    const spotifyId = (await rl.question('Spotify Client ID (opcional, Enter para omitir): ')).trim();
    const appleIcs = (await rl.question('URL Apple Calendar .ics (opcional, Enter para omitir): ')).trim();
    const teamsIcs = (await rl.question('URL Teams/Outlook .ics (opcional, Enter para omitir): ')).trim();

    let password = '';
    let nextHash = currentAuth.lockHash;

    while (true) {
      password = (await rl.question('\nContrasena de Idea Dock (la misma que desbloquea la web): '));
      if (!password || password.length < 4) {
        console.log('Usa una contrasena de al menos 4 caracteres.');
        continue;
      }
      const computed = hashLockPassword(currentAuth.salt, password);
      if (currentAuth.lockHash && computed !== currentAuth.lockHash) {
        console.log('\n[Aviso] Esa contrasena NO coincide con el PUBLIC_LOCK_HASH actual.');
        const ans = (await rl.question('Quieres reemplazar la contrasena actual por esta? [S/N]: ')).trim().toUpperCase();
        if (ans === 'S') {
          nextHash = computed;
          break;
        }
        continue;
      }
      if (!nextHash) nextHash = computed;
      break;
    }

    const payload = {
      PHONEBOX_ENABLED: Boolean(pbUrl),
      PHONEBOX_URL: pbUrl,
      PHONEBOX_TOKEN: pbToken
    };
    if (spotifyId) payload.SPOTIFY_CLIENT_ID = spotifyId;
    if (appleIcs) payload.APPLE_ICS_URL = appleIcs;
    if (teamsIcs) payload.TEAMS_ICS_URL = teamsIcs;

    const encrypted = encryptVaultPayload(password, payload);
    writeAuthConfig({
      salt: currentAuth.salt,
      lockHash: nextHash,
      encryptedConfig: encrypted
    });

    console.log('\n[OK] js/auth-config.js actualizado con configuracion cifrada.');

    const pushAns = (await rl.question('Quieres subir este cambio a GitHub Pages ahora? [S/N]: ')).trim().toUpperCase();
    if (pushAns === 'S') {
      console.log('\nSubiendo a GitHub...');
      const addRes = await execPromise('git', ['add', 'js/auth-config.js']);
      const commitRes = await execPromise('git', ['commit', '-m', 'Update encrypted synced config']);
      const pushRes = await execPromise('git', ['push', 'origin', 'main'], { timeout: 30000 });
      if (addRes.ok && commitRes.ok && pushRes.ok) {
        console.log('[OK] Subido a GitHub. Espera ~1 min y abre tu web en PC/iPhone/POCO.');
      } else {
        console.log('[Aviso] No se pudo completar el push automatico:');
        if (commitRes.stderr) console.log(commitRes.stderr);
        if (pushRes.stderr) console.log(pushRes.stderr);
      }
    } else {
      console.log('\nRecuerda hacer git push cuando quieras aplicarlo en GitHub Pages.');
    }
  } finally {
    rl.close();
  }
}

async function runStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const rawInput = Buffer.concat(chunks).toString('utf8').trim();
  const data = rawInput ? JSON.parse(rawInput) : {};

  const password = String(data.password || '');
  if (!password || password.length < 4) {
    console.log(JSON.stringify({ ok: false, pushed: false, error: 'Escribe la contraseña (mínimo 4 caracteres).' }));
    return;
  }

  const currentAuth = readCurrentAuthConfig();
  const computed = hashLockPassword(currentAuth.salt, password);
  let nextHash = currentAuth.lockHash;
  if (currentAuth.lockHash && computed !== currentAuth.lockHash) {
    if (!data.replacePassword) {
      console.log(
        JSON.stringify({
          ok: false,
          pushed: false,
          error: 'La contraseña no coincide con el bloqueo actual (marca "Reemplazar contraseña" si quieres cambiarla).'
        })
      );
      return;
    }
    nextHash = computed;
  }
  if (!nextHash) nextHash = computed;

  const pbUrl = String(data.pbUrl || '').trim().replace(/\/+$/, '');
  const pbToken = String(data.pbToken || '').trim();
  const spotifyId = String(data.spotifyId || '').trim();
  const appleIcs = String(data.appleIcs || '').trim();
  const teamsIcs = String(data.teamsIcs || '').trim();

  const payload = {
    PHONEBOX_ENABLED: Boolean(pbUrl),
    PHONEBOX_URL: pbUrl,
    PHONEBOX_TOKEN: pbToken
  };
  if (spotifyId) payload.SPOTIFY_CLIENT_ID = spotifyId;
  if (appleIcs) payload.APPLE_ICS_URL = appleIcs;
  if (teamsIcs) payload.TEAMS_ICS_URL = teamsIcs;

  const encrypted = encryptVaultPayload(password, payload);
  writeAuthConfig({
    salt: currentAuth.salt,
    lockHash: nextHash,
    encryptedConfig: encrypted
  });

  if (!data.gitPush) {
    console.log(JSON.stringify({ ok: true, pushed: false, message: 'Bóveda cifrada guardada en js/auth-config.js.' }));
    return;
  }

  const addRes = await execPromise('git', ['add', 'js/auth-config.js']);
  const commitRes = await execPromise('git', ['commit', '-m', 'Update encrypted synced config']);
  const nothingToCommit = /nothing to commit/i.test(`${commitRes.stdout}\n${commitRes.stderr}`);
  if (!addRes.ok || (!commitRes.ok && !nothingToCommit)) {
    console.log(
      JSON.stringify({
        ok: false,
        pushed: false,
        error: commitRes.stderr || addRes.stderr || 'No se pudo hacer commit.'
      })
    );
    return;
  }

  const pushRes = await execPromise('git', ['push', 'origin', 'main'], { timeout: 30000 });
  if (!pushRes.ok) {
    console.log(
      JSON.stringify({
        ok: false,
        pushed: false,
        error: pushRes.stderr || 'Guardado localmente, pero falló git push.'
      })
    );
    return;
  }

  console.log(
    JSON.stringify({
      ok: true,
      pushed: true,
      message: 'Cifrado y subido a GitHub Pages. Espera ~1 min y abre la web.'
    })
  );
}

if (require.main === module) {
  const runner = process.argv.includes('--stdin-json') ? runStdinJson : runCli;
  runner().catch((err) => {
    if (process.argv.includes('--stdin-json')) {
      console.log(JSON.stringify({ ok: false, pushed: false, error: err.message }));
    } else {
      console.error('Error:', err.message);
    }
    process.exit(1);
  });
}

module.exports = {
  encryptVaultPayload,
  hashLockPassword
};
