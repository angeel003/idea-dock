'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { DiscordRpcClient } = require('./discord-rpc');
const { DiscordBotClient } = require('./discord-bot');

const PORT = Number(process.env.PHONEBOX_PORT) || 8765;
const HOST = process.env.PHONEBOX_HOST || '0.0.0.0';
const REMOTE_CONFIG_FILE = path.join(__dirname, '.remote-config.json');
const APPS_CONFIG_FILE = path.join(__dirname, '.apps-config.json');

function resolveAuthToken() {
  const fromEnv = (process.env.PHONEBOX_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    if (fs.existsSync(REMOTE_CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(REMOTE_CONFIG_FILE, 'utf8'));
      const saved = String(cfg?.phoneboxToken || '').trim();
      if (saved) return saved;
    }
  } catch {
    // Ignorar error de lectura
  }
  return '';
}

const TOKEN = resolveAuthToken();
const HELPER_PATH = path.join(__dirname, 'win-helper.ps1');
const HELPER_IDLE_MS = 30000;

const BLOCKED_EXECUTABLES = new Set([
  'cmd', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta',
  'rundll32', 'regsvr32', 'certutil', 'bitsadmin'
]);

function firstExistingPath(candidates, fallback) {
  for (const p of candidates) {
    if (!p) continue;
    try {
      if (fs.existsSync(p)) return p;
      fs.lstatSync(p);
      return p;
    } catch {
      // No existe o sin acceso
    }
  }
  return fallback;
}

function buildDefaultApps() {
  const userProfile = process.env.USERPROFILE || os.homedir();
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const discordUpdater = path.join(localAppData, 'Discord', 'Update.exe');
  const discordUseUpdater = fs.existsSync(discordUpdater);

  return [
    {
      id: 'spotify',
      name: 'Spotify',
      icon: 'music',
      target: firstExistingPath(
        [
          path.join(localAppData, 'Microsoft', 'WindowsApps', 'Spotify.exe'),
          path.join(appData, 'Spotify', 'Spotify.exe')
        ],
        'spotify:'
      ),
      args: []
    },
    {
      id: 'discord',
      name: 'Discord',
      icon: 'chat',
      target: discordUseUpdater ? discordUpdater : 'discord:',
      args: discordUseUpdater ? ['--processStart', 'Discord.exe'] : []
    },
    {
      id: 'deceive',
      name: 'Deceive',
      icon: 'ghost',
      target: firstExistingPath(
        [
          path.join(userProfile, 'Downloads', 'Deceive.exe'),
          path.join(userProfile, 'Desktop', 'Deceive.exe'),
          path.join(userProfile, 'Documents', 'Deceive.exe'),
          path.join(localAppData, 'Deceive', 'Deceive.exe'),
          path.join(programFiles, 'Deceive', 'Deceive.exe')
        ],
        'Deceive.exe'
      ),
      args: []
    },
    {
      id: 'edge',
      name: 'Edge',
      icon: 'browser',
      target: 'msedge.exe',
      args: []
    },
    {
      id: 'steam',
      name: 'Steam',
      icon: 'game',
      target: firstExistingPath([path.join(programFilesX86, 'Steam', 'steam.exe')], 'steam:'),
      args: []
    },
    {
      id: 'vscode',
      name: 'VS Code',
      icon: 'code',
      target: firstExistingPath(
        [
          path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
          path.join(programFiles, 'Microsoft VS Code', 'Code.exe')
        ],
        'code'
      ),
      args: []
    },
    {
      id: 'explorer',
      name: 'Archivos',
      icon: 'folder',
      target: 'explorer.exe',
      args: []
    },
    {
      id: 'calc',
      name: 'Calculadora',
      icon: 'calc',
      target: 'calc.exe',
      args: []
    },
    {
      id: 'notepad',
      name: 'Notas',
      icon: 'file',
      target: 'notepad.exe',
      args: []
    },
    {
      id: 'taskmgr',
      name: 'Tareas',
      icon: 'activity',
      target: 'taskmgr.exe',
      args: []
    }
  ];
}

function loadCustomApps() {
  try {
    if (!fs.existsSync(APPS_CONFIG_FILE)) return [];
    const list = JSON.parse(fs.readFileSync(APPS_CONFIG_FILE, 'utf8'));
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.target === 'string')
      .map((item) => ({
        id: item.id,
        name: item.name,
        icon: item.icon || 'app',
        target: item.target,
        args: Array.isArray(item.args) ? item.args : [],
        custom: true
      }));
  } catch {
    return [];
  }
}

function saveCustomApps(list) {
  fs.writeFileSync(APPS_CONFIG_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function validateCustomAppTarget(raw) {
  const trimmed = String(raw || '').trim().replace(/^"(.*)"$/, '$1');
  if (!trimmed || trimmed.length > 360 || /[&|;><`$\r\n]/.test(trimmed)) {
    return { ok: false, error: 'Ruta o URI no válida.' };
  }

  const baseName = path.basename(trimmed).replace(/\.[^.]+$/, '').toLowerCase();
  if (BLOCKED_EXECUTABLES.has(baseName)) {
    return { ok: false, error: 'Ese ejecutable de sistema está bloqueado por seguridad.' };
  }

  const isSafeUri = /^(?:spotify:|discord:|steam:\/\/|com\.epicgames\.launcher:\/\/|xbox:|ms-[a-z0-9-]+:)/i.test(trimmed);
  const isExePath = /\.(?:exe|lnk|url)$/i.test(trimmed);
  const isExeName = /^[A-Za-z0-9._-]+\.exe$/i.test(trimmed);

  if (!isSafeUri && !isExePath && !isExeName) {
    return { ok: false, error: 'Indica un .exe, acceso directo .lnk/.url o URI de app (spotify:, steam://...).' };
  }

  return { ok: true, target: trimmed };
}

function getAllApps() {
  const defaults = buildDefaultApps().map((a) => ({ ...a, custom: false }));
  const custom = loadCustomApps();
  return [...custom, ...defaults];
}

const MEDIA_VK_MAP = {
  play_pause: 0xB3, // VK_MEDIA_PLAY_PAUSE
  next: 0xB0,       // VK_MEDIA_NEXT_TRACK
  prev: 0xB1        // VK_MEDIA_PREV_TRACK
};

function runExecFile(cmd, args, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr ? stderr.trim() : err.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

// --- Helper persistente con auto-hibernación para ahorrar RAM y evitar spawnear powershell cada 2s ---
class WinHelperClient {
  constructor() {
    this.child = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();
    this.idleTimer = null;
    this.queue = Promise.resolve();
  }

  #touchIdleTimer() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.shutdown();
    }, HELPER_IDLE_MS);
  }

  #ensureStarted() {
    if (this.child && !this.child.killed) {
      this.#touchIdleTimer();
      return;
    }

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER_PATH],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );

    this.child = child;
    this.buffer = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let nlIdx;
      while ((nlIdx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, nlIdx).trim();
        this.buffer = this.buffer.slice(nlIdx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const entry = this.pending.get(msg.id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(msg.id);
            entry.resolve(msg);
          }
        } catch {
          // Ignorar líneas no JSON
        }
      }
    });

    child.on('exit', () => {
      for (const [, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Helper de Windows finalizado'));
      }
      this.pending.clear();
      if (this.child === child) {
        this.child = null;
      }
    });

    this.#touchIdleTimer();
  }

  send(payload, timeoutMs = 8000) {
    const task = this.queue.then(() => this.#sendDirect(payload, timeoutMs));
    this.queue = task.catch(() => {});
    return task;
  }

  #sendDirect(payload, timeoutMs) {
    this.#ensureStarted();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout ejecutando comando ${payload.cmd}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  shutdown() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.child && !this.child.killed) {
      try {
        this.child.stdin.end();
        this.child.kill();
      } catch {
        // Ignorar
      }
    }
    this.child = null;
  }
}

const helper = new WinHelperClient();
const discordRpc = new DiscordRpcClient();
const discordBot = new DiscordBotClient();

// --- Colector CPU y RAM en Node.js puro (coste casi cero) ---
let prevCpuTicks = readCpuTicks();

function readCpuTicks() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function sampleCpuAndRam() {
  const cur = readCpuTicks();
  const idleDiff = cur.idle - prevCpuTicks.idle;
  const totalDiff = cur.total - prevCpuTicks.total;
  prevCpuTicks = cur;

  const cpuPercent = totalDiff > 0
    ? Math.min(100, Math.max(0, Math.round((1 - idleDiff / totalDiff) * 100)))
    : 0;

  const cpus = os.cpus() || [];
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);

  return {
    cpu: cpuPercent,
    cpuCores: cpus.length,
    cpuModel: cpus[0]?.model?.trim() || 'CPU',
    ram: {
      usedGB: Number((usedBytes / 1073741824).toFixed(2)),
      totalGB: Number((totalBytes / 1073741824).toFixed(2)),
      percent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0
    }
  };
}

// --- Estado en caché ---
const cache = {
  ...sampleCpuAndRam(),
  gpu: { available: false, name: 'Detectando...', percent: 0, memUsedMB: null, memTotalMB: null, tempC: null },
  gpus: [],
  disk: { activePercent: 0, readMBs: 0, writeMBs: 0, drives: [] },
  network: { adapter: '', rxKBs: 0, txKBs: 0, linkMbps: 0, ssid: '', signalPercent: null },
  battery: { present: false, percent: null, charging: false, status: 0 },
  media: {
    active: false,
    title: '',
    artist: '',
    album: '',
    status: 'Closed',
    app: '',
    rawApp: '',
    hasArtwork: false,
    artworkId: '',
    positionSec: 0,
    durationSec: 0,
    appAudioFound: false,
    appProcessName: '',
    appVolume: 100,
    appMuted: false
  },
  artwork: {
    key: '',
    id: '',
    contentType: 'image/png',
    buffer: null
  },
  processes: [],
  processTimestamp: null,
  lastClientAt: 0
};

let prevProcessMap = new Map();
let prevProcessAt = Date.now();
let nvidiaGpuCache = null;
let gpuInFlight = false;
let sysStatsInFlight = false;
let mediaInFlight = false;
let procInFlight = false;

async function collectNvidiaGpu() {
  if (gpuInFlight) return;
  gpuInFlight = true;
  try {
    const raw = await runExecFile('nvidia-smi', [
      '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
      '--format=csv,noheader,nounits'
    ]);
    const firstLine = raw.split(/\r?\n/)[0] || '';
    const parts = firstLine.split(',').map((s) => s.trim());
    if (parts.length >= 5) {
      nvidiaGpuCache = {
        available: true,
        name: parts[0],
        percent: Number(parts[1]) || 0,
        memUsedMB: Number(parts[2]) || 0,
        memTotalMB: Number(parts[3]) || 0,
        tempC: Number(parts[4]) || null,
        source: 'nvidia-smi'
      };
      cache.gpu = nvidiaGpuCache;
    }
  } catch {
    nvidiaGpuCache = null;
  } finally {
    gpuInFlight = false;
  }
}

function buildDualGpuList(videoControllers = [], gpuAdapters = []) {
  const controllers = Array.isArray(videoControllers) ? videoControllers : [];
  const rawAdapters = Array.isArray(gpuAdapters) ? gpuAdapters : [];
  // Filtrar adaptadores virtuales sin actividad ni memoria (p.ej. Microsoft Basic Render Driver)
  const activeAdapters = rawAdapters.filter(
    (a) => (Number(a.percent) || 0) > 0 || (Number(a.dedicatedMB) || 0) > 0 || (Number(a.sharedMB) || 0) > 0
  );

  if (nvidiaGpuCache?.available) {
    const integratedName =
      controllers.find((n) => !n.toLowerCase().includes('nvidia')) || 'GPU Integrada';
    // Escoger el LUID no dedicado con mayor memoria compartida/actividad como GPU 0
    const nonDed = activeAdapters
      .filter((a) => (Number(a.dedicatedMB) || 0) === 0)
      .sort((a, b) => (b.sharedMB || 0) - (a.sharedMB || 0) || (b.percent || 0) - (a.percent || 0));
    const gpu0Adapter = nonDed[0] || { percent: 0, sharedMB: 0 };

    const gpu0 = {
      index: 0,
      available: true,
      name: integratedName,
      percent: Number(gpu0Adapter.percent) || 0,
      memUsedMB: Number(gpu0Adapter.sharedMB) || 0,
      memTotalMB: null,
      memLabel: 'compartida',
      tempC: null,
      source: 'perf-counter'
    };

    const gpu1 = {
      index: 1,
      ...nvidiaGpuCache
    };

    return controllers.length <= 1 && !integratedName ? [gpu1] : [gpu0, gpu1];
  }

  // Sin nvidia-smi: emparejar adaptadores encontrados con controladores
  const sortedAdapters = [...activeAdapters].sort((a, b) => (a.dedicatedMB || 0) - (b.dedicatedMB || 0));
  const count = Math.max(controllers.length, sortedAdapters.length);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const ad = sortedAdapters[i] || {};
    out.push({
      index: i,
      available: true,
      name: controllers[i] || `GPU ${i}`,
      percent: Number(ad.percent) || 0,
      memUsedMB: ad.dedicatedMB ? Number(ad.dedicatedMB) : Number(ad.sharedMB) || 0,
      memTotalMB: null,
      memLabel: ad.dedicatedMB ? 'VRAM' : 'compartida',
      tempC: null,
      source: 'perf-counter'
    });
  }
  return out;
}

async function collectSystemStats() {
  if (sysStatsInFlight) return;
  sysStatsInFlight = true;
  try {
    const res = await helper.send({ cmd: 'system_stats' }, 10000);
    if (!res?.ok) return;

    if (res.disk) cache.disk = res.disk;
    if (res.network) cache.network = res.network;
    if (res.battery) cache.battery = res.battery;

    const gpus = buildDualGpuList(res.videoControllers, res.gpuAdapters);
    if (gpus.length > 0) {
      cache.gpus = gpus;
      cache.gpu = gpus[gpus.length - 1];
    }
  } catch {
    // Mantener últimos valores conocidos
  } finally {
    sysStatsInFlight = false;
  }
}

async function collectMediaArtwork(trackKey) {
  try {
    const parsed = await helper.send({ cmd: 'artwork' }, 6000);
    if (parsed?.ok && parsed.base64) {
      cache.artwork = {
        key: trackKey,
        id: String(Date.now()),
        contentType: parsed.contentType || 'image/png',
        buffer: Buffer.from(parsed.base64, 'base64')
      };
      return true;
    }
  } catch {
    // Ignorar error puntual de miniatura
  }
  return false;
}

async function collectMedia() {
  if (mediaInFlight) return;
  mediaInFlight = true;
  try {
    const parsed = await helper.send({ cmd: 'media' }, 6000);
    if (!parsed || !parsed.ok) return;

    if (!parsed.active) {
      cache.artwork = { key: '', id: '', contentType: 'image/png', buffer: null };
      cache.media = {
        active: false,
        title: '',
        artist: '',
        album: '',
        status: 'Closed',
        app: '',
        rawApp: '',
        hasArtwork: false,
        artworkId: '',
        positionSec: 0,
        durationSec: 0,
        appAudioFound: false,
        appProcessName: '',
        appVolume: 100,
        appMuted: false
      };
      return;
    }

    const title = parsed.title || '';
    const artist = parsed.artist || '';
    const album = parsed.album || '';
    const app = parsed.app || '';
    const rawApp = parsed.rawApp || app;
    const trackKey = `${app}|${title}|${artist}|${album}`;

    if (parsed.hasThumb) {
      if (trackKey !== cache.artwork.key || !cache.artwork.buffer) {
        await collectMediaArtwork(trackKey);
      }
    } else {
      cache.artwork = { key: '', id: '', contentType: 'image/png', buffer: null };
    }

    const hasArtwork = Boolean(cache.artwork.buffer && cache.artwork.key === trackKey);
    cache.media = {
      active: true,
      title,
      artist,
      album,
      status: parsed.status || 'Closed',
      app,
      rawApp,
      hasArtwork,
      artworkId: hasArtwork ? cache.artwork.id : '',
      positionSec: Number(parsed.positionSec) || 0,
      durationSec: Number(parsed.durationSec) || 0,
      appAudioFound: Boolean(parsed.appAudioFound),
      appProcessName: parsed.appProcessName || app,
      appVolume: Number.isFinite(Number(parsed.appVolume)) ? Number(parsed.appVolume) : 100,
      appMuted: Boolean(parsed.appMuted)
    };
  } catch {
    // Mantener estado previo
  } finally {
    mediaInFlight = false;
  }
}

async function collectProcesses() {
  if (procInFlight) return cache.processes;
  procInFlight = true;
  try {
    const parsed = await helper.send({ cmd: 'processes' }, 7000);
    if (!parsed?.ok || !parsed.processes) return cache.processes;
    const list = Array.isArray(parsed.processes) ? parsed.processes : [parsed.processes];

    const now = Date.now();
    const elapsedSec = Math.max(0.5, (now - prevProcessAt) / 1000);
    const cores = Math.max(1, cache.cpuCores || os.cpus().length || 1);
    const nextMap = new Map();

    const enriched = list.map((p) => {
      const prev = prevProcessMap.get(p.pid);
      let cpuPercent = 0;
      if (prev && prev.name === p.name && p.cpuSec >= prev.cpuSec) {
        const delta = p.cpuSec - prev.cpuSec;
        cpuPercent = Math.min(100, Math.max(0, Number(((delta / (elapsedSec * cores)) * 100).toFixed(1))));
      }
      nextMap.set(p.pid, { name: p.name, cpuSec: p.cpuSec });
      return {
        pid: p.pid,
        name: p.name,
        memMB: Number(p.memMB) || 0,
        cpuSec: Number(p.cpuSec) || 0,
        cpuPercent,
        title: p.title || ''
      };
    });

    enriched.sort((a, b) => b.memMB - a.memMB || b.cpuPercent - a.cpuPercent);
    prevProcessMap = nextMap;
    prevProcessAt = now;
    cache.processes = enriched;
    cache.processTimestamp = new Date(now).toISOString();
    return enriched;
  } catch {
    return cache.processes;
  } finally {
    procInFlight = false;
  }
}

// --- Timers dormidos hasta que el móvil abra el dock (Wake-on-Mobile) ---
let isAwake = false;

function wakeUpIfNeeded() {
  const now = Date.now();
  cache.lastClientAt = now;
  if (isAwake) return;
  isAwake = true;
  Object.assign(cache, sampleCpuAndRam());
  collectNvidiaGpu().then(() => collectSystemStats());
  collectMedia();
}

setInterval(() => {
  if (Date.now() - cache.lastClientAt < 15000) {
    Object.assign(cache, sampleCpuAndRam());
  } else {
    isAwake = false;
  }
}, 2000);

setInterval(() => {
  if (Date.now() - cache.lastClientAt < 15000) {
    collectNvidiaGpu();
    collectSystemStats();
  }
}, 4000);

setInterval(() => {
  if (Date.now() - cache.lastClientAt < 15000) {
    collectMedia();
  }
}, 3000);

setInterval(() => {
  if (Date.now() - cache.lastClientAt < 15000) {
    collectProcesses();
  }
}, 8000);

setInterval(() => {
  if (cache.lastClientAt > 0 && Date.now() - cache.lastClientAt > 5 * 60 * 1000 && discordBot.isConnected()) {
    discordBot.close();
  }
}, 60000);

// --- Servidor HTTP ---
function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) {
        reject(new Error('Payload demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (TOKEN) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${TOKEN}`) {
      sendJson(res, 401, { error: 'Token no válido o ausente' });
      return;
    }
  }

  wakeUpIfNeeded();
  const pathname = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && pathname === '/apps') {
    const apps = getAllApps().map(({ id, name, icon, custom }) => ({ id, name, icon, custom: Boolean(custom) }));
    sendJson(res, 200, { apps });
    return;
  }

  if (req.method === 'POST' && pathname === '/apps/launch') {
    try {
      const body = await readJsonBody(req);
      const id = String(body.id || '').trim();
      const app = getAllApps().find((a) => a.id === id);
      if (!app) {
        sendJson(res, 404, { error: 'Aplicación no encontrada.' });
        return;
      }
      const resLaunch = await helper.send(
        { cmd: 'launch_app', target: app.target, args: app.args || [] },
        5000
      );
      if (!resLaunch?.ok) {
        sendJson(res, 400, { error: resLaunch?.error || `No se pudo abrir ${app.name}.` });
        return;
      }
      sendJson(res, 200, { ok: true, id: app.id, name: app.name });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al abrir aplicación.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/apps/custom') {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 32);
      if (!name) {
        sendJson(res, 400, { error: 'Indica un nombre para la app.' });
        return;
      }
      const check = validateCustomAppTarget(body.target);
      if (!check.ok) {
        sendJson(res, 400, { error: check.error });
        return;
      }
      const list = loadCustomApps();
      const entry = {
        id: `custom-${Date.now()}`,
        name,
        icon: String(body.icon || 'app').trim() || 'app',
        target: check.target,
        args: [],
        custom: true
      };
      list.unshift(entry);
      saveCustomApps(list);
      const apps = getAllApps().map(({ id, name: n, icon, custom }) => ({ id, name: n, icon, custom: Boolean(custom) }));
      sendJson(res, 200, { ok: true, app: { id: entry.id, name: entry.name, icon: entry.icon, custom: true }, apps });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al guardar app.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/apps/custom/delete') {
    try {
      const body = await readJsonBody(req);
      const id = String(body.id || '').trim();
      const list = loadCustomApps().filter((a) => a.id !== id);
      saveCustomApps(list);
      const apps = getAllApps().map(({ id: aid, name, icon, custom }) => ({ id: aid, name, icon, custom: Boolean(custom) }));
      sendJson(res, 200, { ok: true, apps });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al eliminar app.' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/status') {
    const rssMB = Number((process.memoryUsage().rss / 1048576).toFixed(1));
    sendJson(res, 200, {
      online: true,
      timestamp: new Date().toISOString(),
      hostname: os.hostname(),
      platform: os.platform(),
      uptimeSec: Math.floor(os.uptime()),
      agentRssMB: rssMB,
      cpu: cache.cpu,
      cpuCores: cache.cpuCores,
      cpuModel: cache.cpuModel,
      ram: cache.ram,
      gpu: cache.gpu,
      gpus: cache.gpus,
      disk: cache.disk,
      network: cache.network,
      battery: cache.battery,
      media: cache.media,
      processCount: cache.processes.length,
      topProcesses: cache.processes.slice(0, 5)
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/media/artwork') {
    if (!cache.artwork.buffer) {
      sendJson(res, 404, { error: 'Sin carátula disponible' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': cache.artwork.contentType || 'image/png',
      'Content-Length': cache.artwork.buffer.length
    });
    res.end(cache.artwork.buffer);
    return;
  }

  if (req.method === 'GET' && pathname === '/processes') {
    const stale = !cache.processTimestamp || Date.now() - Date.parse(cache.processTimestamp) > 3500;
    if (cache.processes.length === 0 || stale) {
      await collectProcesses();
    }
    sendJson(res, 200, {
      timestamp: cache.processTimestamp || new Date().toISOString(),
      total: cache.processes.length,
      processes: cache.processes
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/processes/kill') {
    try {
      const body = await readJsonBody(req);
      const pid = Number(body.pid);
      const force = Boolean(body.force);
      if (!Number.isInteger(pid) || pid <= 4) {
        sendJson(res, 403, { error: 'PID no permitido para cierre remoto.' });
        return;
      }
      if (pid === process.pid || (helper.child && pid === helper.child.pid)) {
        sendJson(res, 403, { error: 'No puedes cerrar el propio agente App Dock PC.' });
        return;
      }

      const result = await helper.send({ cmd: 'kill_process', pid, force }, 4000);
      if (!result?.ok) {
        sendJson(res, result?.code === 403 ? 403 : 400, {
          error: result?.error || 'No se pudo cerrar el proceso.'
        });
        return;
      }

      await collectProcesses();
      sendJson(res, 200, { ok: true, pid: result.pid, name: result.name });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al cerrar proceso' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/media/open') {
    try {
      const body = await readJsonBody(req);
      const uri = typeof body.uri === 'string' ? body.uri.trim() : '';
      if (!/^(?:spotify:|https:\/\/open\.spotify\.com\/|https:\/\/music\.youtube\.com\/)/i.test(uri)) {
        sendJson(res, 400, { error: 'URI de música no permitida.' });
        return;
      }
      const openRes = await helper.send({ cmd: 'open_uri', uri }, 3500);
      if (!openRes?.ok) {
        sendJson(res, 400, { error: openRes?.error || 'No se pudo abrir la playlist.' });
        return;
      }
      setTimeout(() => collectMedia(), 1000);
      sendJson(res, 200, { ok: true, uri });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al abrir playlist' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/discord/status') {
    let running = false;
    try {
      const r = await helper.send({ cmd: 'is_running', name: 'Discord' }, 2500);
      running = Boolean(r?.running);
    } catch {
      running = false;
    }

    if (discordBot.isConfigured()) {
      await discordBot.ensureConnected().catch(() => {});
      sendJson(res, 200, {
        running,
        ...discordBot.getStatus()
      });
      return;
    }

    if (running && discordRpc.config.clientId && !discordRpc.state.rpcConnected) {
      await discordRpc.ensureConnected().catch(() => {});
    }

    sendJson(res, 200, {
      running,
      ...discordRpc.getStatus()
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/discord/config') {
    try {
      const body = await readJsonBody(req);
      const hasBotFields =
        Object.prototype.hasOwnProperty.call(body, 'botToken') ||
        Object.prototype.hasOwnProperty.call(body, 'userId');
      if (hasBotFields || (!Object.prototype.hasOwnProperty.call(body, 'clientSecret') && discordBot.isConfigured())) {
        const status = await discordBot.configure({
          botToken: body.botToken,
          userId: body.userId,
          clientId: body.clientId
        });
        sendJson(res, 200, status);
        return;
      }

      const forceRenew = Boolean(body.forceRenew);
      const hasClientId = Object.prototype.hasOwnProperty.call(body, 'clientId');
      const hasClientSecret = Object.prototype.hasOwnProperty.call(body, 'clientSecret');
      const clientId = hasClientId
        ? body.clientId || ''
        : forceRenew
          ? discordRpc.config.clientId
          : '';
      const clientSecret = hasClientSecret
        ? body.clientSecret || ''
        : forceRenew
          ? discordRpc.config.clientSecret
          : '';
      const status = await discordRpc.configure({
        clientId,
        clientSecret,
        forceRenew
      });
      sendJson(res, 200, status);
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al configurar Discord' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/discord/action') {
    try {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action.trim() : '';
      const botActive = discordBot.isConfigured() && discordBot.state.authorized;

      if (action === 'toggle_mute') {
        if (botActive) {
          const vks = Array.isArray(body.hotkey) && body.hotkey.length ? body.hotkey : [0x11, 0x10, 0x4D];
          await helper.send({ cmd: 'send_hotkey', vks }, 2500);
          const vs = { ...discordBot.getStatus().voiceSettings };
          vs.mute = !vs.mute;
          sendJson(res, 200, { ok: true, mode: 'bot-hotkey', voiceSettings: vs });
          return;
        }
        if (discordRpc.state.authorized) {
          const vs = await discordRpc.setMute(!discordRpc.state.voiceSettings.mute);
          sendJson(res, 200, { ok: true, mode: 'rpc', voiceSettings: vs });
          return;
        }
        const vks = Array.isArray(body.hotkey) && body.hotkey.length ? body.hotkey : [0x11, 0x10, 0x4D];
        await helper.send({ cmd: 'send_hotkey', vks }, 2500);
        discordRpc.state.voiceSettings.mute = !discordRpc.state.voiceSettings.mute;
        sendJson(res, 200, { ok: true, mode: 'hotkey', voiceSettings: discordRpc.state.voiceSettings });
        return;
      }

      if (action === 'toggle_deafen') {
        if (botActive) {
          const vks = Array.isArray(body.hotkey) && body.hotkey.length ? body.hotkey : [0x11, 0x10, 0x44];
          await helper.send({ cmd: 'send_hotkey', vks }, 2500);
          const vs = { ...discordBot.getStatus().voiceSettings };
          vs.deaf = !vs.deaf;
          sendJson(res, 200, { ok: true, mode: 'bot-hotkey', voiceSettings: vs });
          return;
        }
        if (discordRpc.state.authorized) {
          const vs = await discordRpc.setDeaf(!discordRpc.state.voiceSettings.deaf);
          sendJson(res, 200, { ok: true, mode: 'rpc', voiceSettings: vs });
          return;
        }
        const vks = Array.isArray(body.hotkey) && body.hotkey.length ? body.hotkey : [0x11, 0x10, 0x44];
        await helper.send({ cmd: 'send_hotkey', vks }, 2500);
        discordRpc.state.voiceSettings.deaf = !discordRpc.state.voiceSettings.deaf;
        sendJson(res, 200, { ok: true, mode: 'hotkey', voiceSettings: discordRpc.state.voiceSettings });
        return;
      }

      if (action === 'leave') {
        if (botActive) {
          const st = await discordBot.leaveVoice();
          sendJson(res, 200, { ok: true, mode: 'bot', status: st });
          return;
        }
        if (discordRpc.state.authorized) {
          const st = await discordRpc.selectVoiceChannel(null);
          sendJson(res, 200, { ok: true, mode: 'rpc', status: st });
          return;
        }
        if (Array.isArray(body.hotkey) && body.hotkey.length) {
          await helper.send({ cmd: 'send_hotkey', vks: body.hotkey }, 2500);
          sendJson(res, 200, { ok: true, mode: 'hotkey' });
          return;
        }
        sendJson(res, 400, {
          error: 'Configura el Bot de Discord (o un atajo para desconectar) para salir de llamada.'
        });
        return;
      }

      if (action === 'select_channel') {
        if (botActive && body.channelId) {
          try {
            const st = await discordBot.moveToChannel(body.guildId, String(body.channelId));
            sendJson(res, 200, { ok: true, mode: 'bot', status: st });
            return;
          } catch (botErr) {
            if (body.guildId) {
              const fallbackUri = `discord://-/channels/${body.guildId}/${body.channelId}`;
              await helper.send({ cmd: 'open_uri', uri: fallbackUri }, 3500);
              sendJson(res, 200, { ok: true, mode: 'uri', uri: fallbackUri });
              return;
            }
            throw botErr;
          }
        }
        if (discordRpc.state.authorized && body.channelId) {
          const st = await discordRpc.selectVoiceChannel(String(body.channelId));
          sendJson(res, 200, { ok: true, mode: 'rpc', status: st });
          return;
        }
        const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
        let discordUri = '';
        if (/^discord:\/\//i.test(rawUrl)) {
          discordUri = rawUrl;
        } else {
          const m = /^https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com(\/channels\/[^\s?#]+)/i.exec(rawUrl);
          if (m) {
            discordUri = `discord://-${m[1]}`;
          } else if (body.guildId && body.channelId) {
            discordUri = `discord://-/channels/${body.guildId}/${body.channelId}`;
          }
        }
        if (!discordUri) {
          sendJson(res, 400, { error: 'Enlace de canal de Discord no válido.' });
          return;
        }
        await helper.send({ cmd: 'open_uri', uri: discordUri }, 3500);
        sendJson(res, 200, { ok: true, mode: 'uri', uri: discordUri });
        return;
      }

      sendJson(res, 400, { error: `Acción de Discord no permitida: ${action}` });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al ejecutar acción de Discord' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/media') {
    try {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action.trim() : '';

      if (MEDIA_VK_MAP[action]) {
        await helper.send({ cmd: 'media_key', vk: MEDIA_VK_MAP[action] }, 3000);
        await new Promise((r) => setTimeout(r, 300));
        await collectMedia();
        sendJson(res, 200, { ok: true, action, media: cache.media });
        return;
      }

      if (action === 'vol_up' || action === 'vol_down' || action === 'mute' || action === 'vol_set') {
        const targetApp = cache.media.app || cache.media.rawApp || '';
        if (!targetApp) {
          sendJson(res, 404, { error: 'No hay ninguna app de música activa para ajustar su volumen.' });
          return;
        }

        let mode = 'delta';
        let value = 0;
        if (action === 'vol_up') {
          mode = 'delta';
          value = 0.1;
        } else if (action === 'vol_down') {
          mode = 'delta';
          value = -0.1;
        } else if (action === 'mute') {
          mode = 'mute_toggle';
          value = 0;
        } else if (action === 'vol_set') {
          const pct = Math.min(100, Math.max(0, Number(body.volume)));
          if (!Number.isFinite(pct)) {
            sendJson(res, 400, { error: 'Valor de volumen no válido' });
            return;
          }
          mode = 'set';
          value = pct / 100;
        }

        const volRes = await helper.send({ cmd: 'app_volume', app: targetApp, mode, value }, 4000);
        if (!volRes?.ok || !volRes.found) {
          sendJson(res, 404, {
            error: volRes?.error || `No se encontró sesión de audio para ${targetApp}.`
          });
          return;
        }

        cache.media = {
          ...cache.media,
          appAudioFound: true,
          appProcessName: volRes.processName || cache.media.appProcessName,
          appVolume: Number(volRes.volume),
          appMuted: Boolean(volRes.muted)
        };

        sendJson(res, 200, { ok: true, action, media: cache.media });
        return;
      }

      if (action === 'seek') {
        const positionSec = Number(body.positionSec);
        if (!Number.isFinite(positionSec) || positionSec < 0) {
          sendJson(res, 400, { error: 'Posición de reproducción no válida' });
          return;
        }
        const seekRes = await helper.send({ cmd: 'media_seek', positionSec }, 3500);
        const supported = Boolean(seekRes?.supported);
        if (supported && cache.media?.active) {
          cache.media = {
            ...cache.media,
            positionSec: Math.round(positionSec)
          };
          setTimeout(() => collectMedia(), 500);
        }
        sendJson(res, 200, { ok: true, action: 'seek', supported, positionSec, media: cache.media });
        return;
      }

      sendJson(res, 400, { error: `Acción multimedia no permitida: ${action}` });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al ejecutar comando multimedia' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/audio/mixer') {
    try {
      const mix = await helper.send({ cmd: 'audio_mixer' }, 3500);
      if (!mix?.ok) {
        sendJson(res, 500, { error: mix?.error || 'No se pudo leer el mezclador de audio.' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        master: mix.master || { volume: 100, muted: false },
        sessions: Array.isArray(mix.sessions) ? mix.sessions : []
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Error leyendo el mezclador de audio.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/audio/master') {
    try {
      const body = await readJsonBody(req);
      const rawMode = typeof body.mode === 'string' ? body.mode.trim() : 'set';
      let mode = rawMode;
      let value = 0;

      if (rawMode === 'set') {
        const pct = Math.min(100, Math.max(0, Number(body.volume)));
        if (!Number.isFinite(pct)) {
          sendJson(res, 400, { error: 'Valor de volumen general no válido.' });
          return;
        }
        value = pct / 100;
      } else if (rawMode === 'delta') {
        const deltaPct = Number(body.delta);
        if (!Number.isFinite(deltaPct)) {
          sendJson(res, 400, { error: 'Incremento de volumen no válido.' });
          return;
        }
        value = deltaPct / 100;
      } else if (rawMode === 'mute_toggle') {
        mode = 'mute_toggle';
        value = 0;
      } else {
        sendJson(res, 400, { error: 'Modo de volumen no permitido.' });
        return;
      }

      const mRes = await helper.send({ cmd: 'master_volume', mode, value }, 3500);
      if (!mRes?.ok) {
        sendJson(res, 500, { error: mRes?.error || 'No se pudo ajustar el volumen general.' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        master: {
          volume: Number(mRes.volume),
          muted: Boolean(mRes.muted)
        }
      });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al ajustar el volumen general.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/audio/app') {
    try {
      const body = await readJsonBody(req);
      const appName = typeof body.app === 'string' ? body.app.trim() : '';
      if (!appName) {
        sendJson(res, 400, { error: 'Falta especificar la aplicación.' });
        return;
      }
      const rawMode = typeof body.mode === 'string' ? body.mode.trim() : 'set';
      let mode = rawMode;
      let value = 0;

      if (rawMode === 'set') {
        const pct = Math.min(100, Math.max(0, Number(body.volume)));
        if (!Number.isFinite(pct)) {
          sendJson(res, 400, { error: 'Valor de volumen no válido.' });
          return;
        }
        value = pct / 100;
      } else if (rawMode === 'delta') {
        const deltaPct = Number(body.delta);
        if (!Number.isFinite(deltaPct)) {
          sendJson(res, 400, { error: 'Incremento de volumen no válido.' });
          return;
        }
        value = deltaPct / 100;
      } else if (rawMode === 'mute_toggle') {
        mode = 'mute_toggle';
        value = 0;
      } else {
        sendJson(res, 400, { error: 'Modo de volumen no permitido.' });
        return;
      }

      const volRes = await helper.send({ cmd: 'app_volume', app: appName, mode, value }, 3500);
      if (!volRes?.ok || !volRes.found) {
        sendJson(res, 404, {
          error: volRes?.error || `No se encontró sesión de audio para ${appName}.`
        });
        return;
      }

      const currentMediaProc = (cache.media?.appProcessName || cache.media?.app || '').toLowerCase();
      if (
        cache.media?.active &&
        currentMediaProc &&
        (currentMediaProc === appName.toLowerCase() ||
          currentMediaProc === String(volRes.processName || '').toLowerCase())
      ) {
        cache.media = {
          ...cache.media,
          appAudioFound: true,
          appProcessName: volRes.processName || cache.media.appProcessName,
          appVolume: Number(volRes.volume),
          appMuted: Boolean(volRes.muted)
        };
      }

      sendJson(res, 200, {
        ok: true,
        app: volRes.processName || appName,
        volume: Number(volRes.volume),
        muted: Boolean(volRes.muted)
      });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Error al ajustar volumen de aplicación.' });
    }
    return;
  }

  sendJson(res, 404, { error: 'Ruta no encontrada' });
});

server.on('error', (err) => {
  console.error(`[App Dock PC] Error del servidor: ${err.message}`);
  helper.shutdown();
  process.exit(1);
});

process.on('SIGINT', () => {
  discordBot.close();
  discordRpc.close();
  helper.shutdown();
  process.exit(0);
});

process.on('SIGTERM', () => {
  discordBot.close();
  discordRpc.close();
  helper.shutdown();
  process.exit(0);
});

server.listen(PORT, HOST, () => {
  console.log('==============================================');
  console.log('  App Dock PC Agent (Bajo consumo) activo');
  console.log('==============================================');
  console.log(`  Local:     http://localhost:${PORT}`);

  const nets = os.networkInterfaces();
  for (const [ifaceName, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        console.log(`  Red (${ifaceName}): http://${addr.address}:${PORT}`);
      }
    }
  }
  console.log(`  Auth Token: ${TOKEN ? 'ACTIVADO' : 'Desactivado (red local)'}`);
  console.log('  Pulsa Ctrl+C para detener el agente.');
  console.log('==============================================');
});
