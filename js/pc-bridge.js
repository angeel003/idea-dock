export const DEFAULT_TIMEOUT_MS = 6500;

function validatePhoneBoxConfig(config) {
  if (!config?.PHONEBOX_ENABLED) {
    return { ok: false, enabled: false, baseUrl: '', token: '', error: null };
  }
  const rawUrl = typeof config.PHONEBOX_URL === 'string' ? config.PHONEBOX_URL.trim() : '';
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return {
      ok: false,
      enabled: true,
      baseUrl: '',
      token: '',
      error: 'URL de App Dock PC no válida'
    };
  }
  const token = typeof config.PHONEBOX_TOKEN === 'string' ? config.PHONEBOX_TOKEN.trim() : '';
  return {
    ok: true,
    enabled: true,
    baseUrl: rawUrl.replace(/\/+$/, ''),
    token,
    error: null
  };
}

function buildAuthHeaders(token, extra = {}) {
  const headers = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Consulta métricas en tiempo real del agente local PhoneBox.
 * Mientras PHONEBOX_ENABLED sea false (por defecto), NO realiza ninguna petición de red.
 */
export async function fetchPcMetrics(config, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled) {
    return { enabled: false, connected: false, latencyMs: null, data: null, error: null };
  }
  if (!check.ok) {
    return { enabled: true, connected: false, latencyMs: null, data: null, error: check.error };
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/status`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });

    if (!response.ok) {
      return {
        enabled: true,
        connected: false,
        latencyMs: Date.now() - startedAt,
        data: null,
        error: response.status === 401 ? 'Token incorrecto (401)' : `HTTP ${response.status}`
      };
    }

    const data = await response.json();
    return {
      enabled: true,
      connected: true,
      latencyMs: Date.now() - startedAt,
      data,
      error: null
    };
  } catch (err) {
    return {
      enabled: true,
      connected: false,
      latencyMs: null,
      data: null,
      error: err.name === 'AbortError' ? `Timeout (${timeoutMs} ms)` : err.message || 'Sin conexión'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Obtiene la lista completa de procesos en ejecución del PC.
 */
export async function fetchPcProcesses(config, timeoutMs = 3500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/processes`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(response.status === 401 ? 'Token de PhoneBox incorrecto (401)' : `HTTP ${response.status}`);
    }

    return await response.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al leer procesos del PC.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cierra una aplicación / proceso en ejecución en el PC por su PID.
 */
export async function killPcProcess(config, pid, force = false, timeoutMs = 4500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/processes/kill`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pid: Number(pid), force: Boolean(force) }),
      signal: controller.signal,
      cache: 'no-store'
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al cerrar la aplicación.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Descarga la carátula de la canción en reproducción como Blob (null si no hay o está desactivado).
 */
export async function fetchMediaArtwork(config, timeoutMs = 3000) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/media/artwork`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!response.ok) return null;
    return await response.blob();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Envía un comando multimedia al PC (play_pause, next, prev, vol_up, vol_down, mute, vol_set, seek).
 */
export async function sendMediaControl(config, action, extraPayload = {}, timeoutMs = 2500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/media`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action, ...extraPayload }),
      signal: controller.signal,
      cache: 'no-store'
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al enviar comando multimedia.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Abre una URI de música (Spotify / YouTube Music) en el PC mediante PhoneBox.
 */
export async function openMediaUri(config, uri, timeoutMs = 3500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/media/open`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ uri }),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al abrir la playlist en el PC.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consulta el estado actual de Discord en el PC (proceso + RPC si está configurado).
 */
export async function fetchDiscordStatus(config, timeoutMs = 2500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    return {
      enabled: false,
      running: false,
      rpcConnected: false,
      authorized: false,
      inCall: false,
      channel: null,
      participants: [],
      voiceSettings: { mute: false, deaf: false },
      voiceChannels: [],
      lastError: check.error || ''
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/discord/status`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return { enabled: true, ...data };
  } catch (err) {
    return {
      enabled: true,
      running: false,
      rpcConnected: false,
      authorized: false,
      inCall: false,
      channel: null,
      participants: [],
      voiceSettings: { mute: false, deaf: false },
      voiceChannels: [],
      lastError: err.name === 'AbortError' ? 'Timeout Discord' : err.message || 'Sin conexión'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Envía una acción de voz a Discord (toggle_mute, toggle_deafen, leave, select_channel).
 */
export async function sendDiscordAction(config, action, payload = {}, timeoutMs = 3500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/discord/action`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action, ...payload }),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al controlar Discord.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Envía las credenciales opcionales de Discord RPC al agente local PhoneBox.
 */
export async function configureDiscordRpc(config, creds, timeoutMs = 4000) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${check.baseUrl}/discord/config`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(creds || {}),
      signal: controller.signal,
      cache: 'no-store'
    });
    return await response.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Obtiene el estado completo del mezclador de audio de Windows (volumen general + sesiones por programa).
 */
export async function fetchAudioMixer(config, timeoutMs = 3500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/audio/mixer`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al leer el mezclador.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ajusta el volumen general del PC (mode: set | delta | mute_toggle).
 */
export async function setMasterVolume(config, { mode = 'set', volume = 50, delta = 0 } = {}, timeoutMs = 2500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/audio/master`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ mode, volume, delta }),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ajusta el volumen de un programa específico del PC (mode: set | delta | mute_toggle).
 */
export async function setAppVolume(config, { app, mode = 'set', volume = 50, delta = 0 } = {}, timeoutMs = 2500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/audio/app`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ app, mode, volume, delta }),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gestor aislado para sondear PhoneBox adaptativamente solo cuando el usuario lo habilite.
 */
export async function fetchPcApps(config, timeoutMs = 3500) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/apps`, {
      method: 'GET',
      headers: buildAuthHeaders(check.token),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function launchPcApp(config, id, timeoutMs = 6000) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/apps/launch`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function addCustomPcApp(config, { name, target, icon = 'app' }, timeoutMs = 4000) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/apps/custom`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, target, icon }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteCustomPcApp(config, id, timeoutMs = 4000) {
  const check = validatePhoneBoxConfig(config);
  if (!check.enabled || !check.ok) {
    throw new Error(check.error || 'App Dock PC no está activado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${check.baseUrl}/apps/custom/delete`, {
      method: 'POST',
      headers: buildAuthHeaders(check.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export class PcBridge {
  constructor() {
    this.timerId = null;
    this.running = false;
    this.inFlight = false;
  }

  async pollOnce(getConfig, onUpdate) {
    if (this.inFlight) return null;
    this.inFlight = true;
    try {
      const cfg = getConfig?.();
      const result = await fetchPcMetrics(cfg);
      onUpdate?.(result);
      return result;
    } finally {
      this.inFlight = false;
    }
  }

  start(getConfig, onUpdate, { onlineIntervalMs = 2000, offlineIntervalMs = 8000 } = {}) {
    this.stop();
    const cfg = getConfig?.();
    if (!cfg?.PHONEBOX_ENABLED) {
      onUpdate?.({ enabled: false, connected: false, latencyMs: null, data: null, error: null });
      return;
    }

    this.running = true;

    const tick = async () => {
      if (!this.running) return;
      const currentCfg = getConfig?.();
      if (!currentCfg?.PHONEBOX_ENABLED) {
        this.stop();
        onUpdate?.({ enabled: false, connected: false, latencyMs: null, data: null, error: null });
        return;
      }

      const res = await this.pollOnce(getConfig, onUpdate);
      if (!this.running) return;
      const delay = res?.connected ? onlineIntervalMs : offlineIntervalMs;
      this.timerId = setTimeout(tick, delay);
    };

    tick();
  }

  stop() {
    this.running = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }
}
