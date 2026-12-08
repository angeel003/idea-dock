'use strict';

const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const AUTH_FILE = path.join(__dirname, '.discord-auth.json');
const MAX_RECENT_CHANNELS = 8;

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

function encodeFrame(op, payload) {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.allocUnsafe(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function buildAvatarUrl(user) {
  if (!user?.id) return '';
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }
  const idx = Number(BigInt(user.id) >> 22n) % 6;
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

class DiscordRpcClient {
  constructor() {
    this.socket = null;
    this.recvBuf = Buffer.alloc(0);
    this.pending = new Map();
    this.config = { clientId: '', clientSecret: '', redirectUri: 'http://localhost' };
    this.tokens = null;
    this.connecting = false;

    this.state = {
      rpcConnected: false,
      authorized: false,
      inCall: false,
      channel: null,
      participants: [],
      voiceSettings: { mute: false, deaf: false },
      voiceChannels: [],
      lastError: ''
    };

    this.subscribedChannelId = null;
    this.guildNameMap = new Map();
    this.recentChannels = [];
    this.loadAuthStore();
  }

  loadAuthStore() {
    try {
      if (!fs.existsSync(AUTH_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      if (raw?.clientId) this.config.clientId = String(raw.clientId).trim();
      if (raw?.clientSecret) this.config.clientSecret = String(raw.clientSecret).trim();
      if (raw?.redirectUri) this.config.redirectUri = String(raw.redirectUri).trim();
      if (raw?.tokens?.access_token) this.tokens = raw.tokens;
      if (Array.isArray(raw?.recentChannels)) {
        this.recentChannels = raw.recentChannels
          .filter((c) => c && typeof c.id === 'string' && c.id && typeof c.name === 'string')
          .slice(0, MAX_RECENT_CHANNELS)
          .map((c) => ({
            id: String(c.id),
            name: String(c.name),
            guildId: String(c.guildId || ''),
            guildName: String(c.guildName || '')
          }));
        this.state.voiceChannels = [...this.recentChannels];
      }
    } catch {
      // Ignorar si no existe o está corrupto
    }
  }

  saveAuthStore() {
    try {
      let existing = {};
      if (fs.existsSync(AUTH_FILE)) {
        try {
          existing = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')) || {};
        } catch {
          existing = {};
        }
      }
      fs.writeFileSync(
        AUTH_FILE,
        JSON.stringify({
          ...existing,
          clientId: this.config.clientId,
          clientSecret: this.config.clientSecret,
          redirectUri: this.config.redirectUri,
          tokens: this.tokens,
          recentChannels: this.recentChannels
        }, null, 2),
        'utf8'
      );
    } catch {
      // Ignorar fallo de escritura
    }
  }

  recordRecentChannel(ch, persist = true) {
    if (!ch?.id || !ch?.name) return;
    const entry = {
      id: String(ch.id),
      name: String(ch.name),
      guildId: String(ch.guildId || ''),
      guildName: String(ch.guildName || '')
    };
    this.recentChannels = [
      entry,
      ...this.recentChannels.filter((c) => c.id !== entry.id)
    ].slice(0, MAX_RECENT_CHANNELS);
    this.state.voiceChannels = [...this.recentChannels];
    if (persist) {
      this.saveAuthStore();
    }
  }

  getStatus() {
    return {
      configured: Boolean(this.config.clientId),
      rpcConnected: this.state.rpcConnected,
      authorized: this.state.authorized,
      inCall: this.state.inCall,
      channel: this.state.channel,
      participants: this.state.participants,
      voiceSettings: this.state.voiceSettings,
      voiceChannels: this.state.voiceChannels,
      lastError: this.state.lastError
    };
  }

  async configure({ clientId = '', clientSecret = '', redirectUri = 'http://localhost', forceRenew = false }) {
    const cleanId = String(clientId).trim();
    const cleanSecret = String(clientSecret).trim();
    const changedClient = cleanId !== this.config.clientId;
    this.config = {
      clientId: cleanId,
      clientSecret: cleanSecret,
      redirectUri: String(redirectUri || 'http://localhost').trim()
    };
    if (changedClient || forceRenew) {
      this.tokens = null;
    }
    this.saveAuthStore();
    this.close();
    if (!cleanId) {
      this.state.lastError = '';
      return this.getStatus();
    }
    await this.ensureConnected();
    return this.getStatus();
  }

  async ensureConnected() {
    if (!this.config.clientId) return false;
    if (this.socket && this.state.rpcConnected) return true;
    if (this.connecting) return false;
    this.connecting = true;

    try {
      for (let i = 0; i < 10; i += 1) {
        const pipePath = `\\\\.\\pipe\\discord-ipc-${i}`;
        const connected = await this.#tryPipe(pipePath);
        if (connected) {
          return true;
        }
      }
      this.state.lastError = 'No se detectó el cliente de escritorio de Discord abierto.';
      return false;
    } finally {
      this.connecting = false;
    }
  }

  #tryPipe(pipePath) {
    return new Promise((resolve) => {
      const sock = net.createConnection(pipePath);
      let settled = false;

      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const timeout = setTimeout(() => {
        sock.destroy();
        finish(false);
      }, 1500);

      sock.once('connect', () => {
        clearTimeout(timeout);
        this.socket = sock;
        this.recvBuf = Buffer.alloc(0);
        this.#attachSocketEvents(sock);

        const readyWaiter = setTimeout(() => {
          this.state.lastError = 'Discord no respondió al handshake RPC.';
          this.close();
          finish(false);
        }, 2500);

        this.onceReady = async () => {
          clearTimeout(readyWaiter);
          this.state.rpcConnected = true;
          this.state.lastError = '';
          await this.#authenticateFlow();
          finish(true);
        };

        sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.config.clientId }));
      });

      sock.once('error', () => {
        clearTimeout(timeout);
        sock.destroy();
        finish(false);
      });
    });
  }

  #attachSocketEvents(sock) {
    sock.on('data', (chunk) => {
      this.recvBuf = Buffer.concat([this.recvBuf, chunk]);
      while (this.recvBuf.length >= 8) {
        const op = this.recvBuf.readUInt32LE(0);
        const len = this.recvBuf.readUInt32LE(4);
        if (this.recvBuf.length < 8 + len) break;
        const bodyBuf = this.recvBuf.subarray(8, 8 + len);
        this.recvBuf = this.recvBuf.subarray(8 + len);

        if (op === OP_CLOSE) {
          this.close();
          return;
        }
        if (op === OP_FRAME) {
          try {
            const msg = JSON.parse(bodyBuf.toString('utf8'));
            this.#handleFrame(msg);
          } catch {
            // Ignorar frame inválido
          }
        }
      }
    });

    sock.on('close', () => {
      if (this.socket === sock) {
        this.socket = null;
      }
      this.state.rpcConnected = false;
      this.state.authorized = false;
      this.state.inCall = false;
      this.state.channel = null;
      this.state.participants = [];
      this.subscribedChannelId = null;
      for (const [, p] of this.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error('Conexión IPC con Discord cerrada.'));
      }
      this.pending.clear();
    });

    sock.on('error', () => {
      // Manejado en close
    });
  }

  #handleFrame(msg) {
    if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
      if (this.onceReady) {
        const fn = this.onceReady;
        this.onceReady = null;
        fn(msg.data);
      }
      return;
    }

    if (msg.cmd === 'DISPATCH') {
      this.#handleEvent(msg.evt, msg.data);
      return;
    }

    if (msg.nonce && this.pending.has(msg.nonce)) {
      const entry = this.pending.get(msg.nonce);
      this.pending.delete(msg.nonce);
      clearTimeout(entry.timer);
      if (msg.evt === 'ERROR') {
        entry.reject(new Error(msg.data?.message || 'Error RPC de Discord'));
      } else {
        entry.resolve(msg.data);
      }
    }
  }

  request(cmd, args = {}, evt = undefined, timeoutMs = 5000) {
    if (!this.socket) {
      return Promise.reject(new Error('Discord IPC no conectado.'));
    }
    const nonce = crypto.randomUUID();
    const payload = { cmd, args, nonce };
    if (evt) payload.evt = evt;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error(`Timeout RPC en ${cmd}`));
      }, timeoutMs);

      this.pending.set(nonce, { resolve, reject, timer });
      this.socket.write(encodeFrame(OP_FRAME, payload));
    });
  }

  async #refreshAccessToken() {
    if (!this.tokens?.refresh_token || !this.config.clientId || !this.config.clientSecret) {
      return false;
    }
    try {
      const body = new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: this.tokens.refresh_token
      });

      const res = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.access_token) {
        return false;
      }

      this.tokens = {
        ...json,
        refresh_token: json.refresh_token || this.tokens.refresh_token
      };
      this.saveAuthStore();
      return true;
    } catch {
      return false;
    }
  }

  async #authenticateFlow() {
    try {
      if (this.tokens?.access_token) {
        try {
          await this.request('AUTHENTICATE', { access_token: this.tokens.access_token });
          await this.#onAuthorized();
          return;
        } catch {
          const refreshed = await this.#refreshAccessToken();
          if (refreshed && this.tokens?.access_token) {
            try {
              await this.request('AUTHENTICATE', { access_token: this.tokens.access_token });
              await this.#onAuthorized();
              return;
            } catch {
              this.tokens = null;
            }
          } else {
            this.tokens = null;
          }
        }
      }

      if (!this.config.clientSecret) {
        this.state.authorized = false;
        this.state.lastError = 'Falta DISCORD_CLIENT_SECRET para completar OAuth RPC local (usando atajos de teclado).';
        return;
      }

      let authRes;
      try {
        authRes = await this.request(
          'AUTHORIZE',
          {
            client_id: this.config.clientId,
            scopes: ['rpc', 'rpc.voice.read', 'rpc.voice.write']
          },
          undefined,
          30000
        );
      } catch {
        authRes = await this.request(
          'AUTHORIZE',
          {
            client_id: this.config.clientId,
            scopes: ['rpc']
          },
          undefined,
          30000
        );
      }

      if (!authRes?.code) {
        throw new Error('Discord no devolvió código de autorización.');
      }

      const body = new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'authorization_code',
        code: authRes.code,
        redirect_uri: this.config.redirectUri
      });

      const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });

      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || tokenJson.error || `OAuth HTTP ${tokenRes.status}`);
      }

      this.tokens = tokenJson;
      this.saveAuthStore();
      await this.request('AUTHENTICATE', { access_token: this.tokens.access_token });
      await this.#onAuthorized();
    } catch (err) {
      this.state.authorized = false;
      this.state.lastError = `Discord RPC restringido o rechazado (${err.message}). Se usarán atajos globales.`;
    }
  }

  async #onAuthorized() {
    this.state.authorized = true;
    this.state.lastError = '';

    await Promise.allSettled([
      this.request('SUBSCRIBE', {}, 'VOICE_CHANNEL_SELECT'),
      this.request('SUBSCRIBE', {}, 'VOICE_SETTINGS_UPDATE')
    ]);

    await this.#syncVoiceSettings();
    await this.refreshChannels();
    await this.#syncSelectedChannel();
  }

  async #syncVoiceSettings() {
    try {
      const vs = await this.request('GET_VOICE_SETTINGS');
      if (vs) {
        this.state.voiceSettings = { mute: Boolean(vs.mute), deaf: Boolean(vs.deaf) };
      }
    } catch {
      // Ignorar
    }
  }

  async #syncSelectedChannel() {
    try {
      const ch = await this.request('GET_SELECTED_VOICE_CHANNEL');
      if (!ch || !ch.id) {
        this.state.inCall = false;
        this.state.channel = null;
        this.state.participants = [];
        await this.#unsubscribeChannelEvents();
        return;
      }

      this.state.inCall = true;
      this.state.channel = {
        id: ch.id,
        name: ch.name || 'Canal de voz',
        guildId: ch.guild_id || '',
        guildName: this.guildNameMap.get(ch.guild_id) || 'Llamada / Servidor'
      };
      this.state.participants = Array.isArray(ch.voice_states)
        ? ch.voice_states.map((vs) => this.#mapVoiceState(vs))
        : [];

      this.recordRecentChannel(this.state.channel, true);
      await this.#subscribeChannelEvents(ch.id);
    } catch {
      // Ignorar
    }
  }

  #mapVoiceState(vs) {
    const user = vs.user || {};
    const voiceState = vs.voice_state || {};
    return {
      id: user.id || '',
      username: user.username || 'Usuario',
      displayName: vs.nick || user.global_name || user.username || 'Usuario',
      avatarUrl: buildAvatarUrl(user),
      speaking: false,
      mute: Boolean(voiceState.mute || voiceState.self_mute),
      deaf: Boolean(voiceState.deaf || voiceState.self_deaf),
      selfMute: Boolean(voiceState.self_mute),
      selfDeaf: Boolean(voiceState.self_deaf)
    };
  }

  async #unsubscribeChannelEvents() {
    if (!this.subscribedChannelId) return;
    const chId = this.subscribedChannelId;
    this.subscribedChannelId = null;
    for (const evt of ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP']) {
      await this.request('UNSUBSCRIBE', { channel_id: chId }, evt).catch(() => {});
    }
  }

  async #subscribeChannelEvents(channelId) {
    if (this.subscribedChannelId === channelId) return;
    await this.#unsubscribeChannelEvents();
    this.subscribedChannelId = channelId;
    for (const evt of ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP']) {
      await this.request('SUBSCRIBE', { channel_id: channelId }, evt).catch(() => {});
    }
  }

  #handleEvent(evt, data) {
    if (evt === 'VOICE_SETTINGS_UPDATE' && data) {
      this.state.voiceSettings = { mute: Boolean(data.mute), deaf: Boolean(data.deaf) };
      return;
    }

    if (evt === 'VOICE_CHANNEL_SELECT') {
      this.#syncSelectedChannel();
      return;
    }

    if (evt === 'VOICE_STATE_CREATE' && data) {
      const mapped = this.#mapVoiceState(data);
      const idx = this.state.participants.findIndex((p) => p.id === mapped.id);
      if (idx >= 0) this.state.participants[idx] = { ...this.state.participants[idx], ...mapped };
      else this.state.participants.push(mapped);
      return;
    }

    if (evt === 'VOICE_STATE_UPDATE' && data) {
      const mapped = this.#mapVoiceState(data);
      const idx = this.state.participants.findIndex((p) => p.id === mapped.id);
      if (idx >= 0) this.state.participants[idx] = { ...this.state.participants[idx], ...mapped };
      return;
    }

    if (evt === 'VOICE_STATE_DELETE' && data?.user?.id) {
      this.state.participants = this.state.participants.filter((p) => p.id !== data.user.id);
      return;
    }

    if (evt === 'SPEAKING_START' && data?.user_id) {
      const target = this.state.participants.find((p) => p.id === data.user_id);
      if (target) target.speaking = true;
      return;
    }

    if (evt === 'SPEAKING_STOP' && data?.user_id) {
      const target = this.state.participants.find((p) => p.id === data.user_id);
      if (target) target.speaking = false;
    }
  }

  async refreshChannels() {
    if (!this.state.authorized) return [];
    try {
      const guildsRes = await this.request('GET_GUILDS');
      const guilds = Array.isArray(guildsRes?.guilds) ? guildsRes.guilds : [];
      for (const g of guilds) {
        if (g?.id && g?.name) {
          this.guildNameMap.set(g.id, g.name);
        }
      }
      this.recentChannels = this.recentChannels.map((c) => ({
        ...c,
        guildName: (c.guildId && this.guildNameMap.get(c.guildId)) || c.guildName
      }));
      this.state.voiceChannels = [...this.recentChannels];
      return this.state.voiceChannels;
    } catch {
      return [...this.recentChannels];
    }
  }

  async setMute(mute) {
    const res = await this.request('SET_VOICE_SETTINGS', { mute: Boolean(mute) });
    this.state.voiceSettings = { mute: Boolean(res?.mute), deaf: Boolean(res?.deaf) };
    return this.state.voiceSettings;
  }

  async setDeaf(deaf) {
    const res = await this.request('SET_VOICE_SETTINGS', { deaf: Boolean(deaf) });
    this.state.voiceSettings = { mute: Boolean(res?.mute), deaf: Boolean(res?.deaf) };
    return this.state.voiceSettings;
  }

  async selectVoiceChannel(channelId) {
    await this.request('SELECT_VOICE_CHANNEL', { channel_id: channelId || null });
    await this.#syncSelectedChannel();
    return this.getStatus();
  }

  close() {
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // Ignorar
      }
      this.socket = null;
    }
    this.state.rpcConnected = false;
    this.state.authorized = false;
    this.subscribedChannelId = null;
  }
}

module.exports = { DiscordRpcClient };
