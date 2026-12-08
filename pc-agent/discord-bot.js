'use strict';

const fs = require('node:fs');
const path = require('node:path');

const AUTH_FILE = path.join(__dirname, '.discord-auth.json');
const DISCORD_GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
const DISCORD_API_BASE = 'https://discord.com/api/v10';

const INTENT_GUILDS = 1 << 0;
const INTENT_GUILD_MEMBERS = 1 << 1;
const INTENT_GUILD_VOICE_STATES = 1 << 7;

// VIEW_CHANNEL (1024) | CONNECT (1048576) | MOVE_MEMBERS (16777216)
const BOT_INVITE_PERMISSIONS = '17826816';

function buildAvatarUrl(user) {
  if (!user?.id) return '';
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }
  try {
    const idx = Number(BigInt(user.id) >> 22n) % 6;
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
}

function buildBotInviteUrl(clientId) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) return '';
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(cleanId)}&permissions=${BOT_INVITE_PERMISSIONS}&scope=bot`;
}

class DiscordBotClient {
  constructor() {
    this.ws = null;
    this.seq = null;
    this.sessionId = '';
    this.botUser = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.connecting = false;
    this.manualClose = false;
    this.fatalAuthError = false;
    this.allowMembersIntent = true;
    this.readyWaiters = [];

    this.config = {
      botToken: '',
      userId: ''
    };
    this.rawStore = {};

    this.guilds = new Map();
    this.memberFetchInFlight = new Set();

    this.state = {
      rpcConnected: false,
      authorized: false,
      inCall: false,
      guild: null,
      channel: null,
      user: null,
      participants: [],
      voiceSettings: { mute: false, deaf: false, selfMute: false, selfDeaf: false },
      voiceChannels: [],
      lastError: '',
      usingFallbackIntents: false
    };

    this.loadAuthStore();
  }

  loadAuthStore() {
    try {
      if (!fs.existsSync(AUTH_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      if (raw && typeof raw === 'object') {
        this.rawStore = { ...raw };
        this.config.botToken = String(raw.botToken || '').trim();
        this.config.userId = String(raw.userId || '').trim();
      }
    } catch {
      // Ignorar si no existe o está corrupto
    }
  }

  saveAuthStore(extra = {}) {
    try {
      let current = {};
      if (fs.existsSync(AUTH_FILE)) {
        try {
          current = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')) || {};
        } catch {
          current = {};
        }
      }
      const next = {
        ...current,
        ...extra,
        botToken: this.config.botToken,
        userId: this.config.userId
      };
      this.rawStore = next;
      fs.writeFileSync(AUTH_FILE, JSON.stringify(next, null, 2), 'utf8');
    } catch {
      // Ignorar fallo de escritura
    }
  }

  isConfigured() {
    this.loadAuthStore();
    return Boolean(this.config.botToken);
  }

  isConnected() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.state.authorized);
  }

  getStatus() {
    const botTag = this.botUser
      ? this.botUser.global_name || this.botUser.username || ''
      : '';
    return {
      mode: 'bot',
      configured: Boolean(this.config.botToken),
      rpcConnected: this.state.rpcConnected,
      authorized: this.state.authorized,
      botTag,
      guildsCount: this.guilds.size,
      user: this.state.user,
      inCall: this.state.inCall,
      guild: this.state.guild,
      channel: this.state.channel,
      participants: this.state.participants,
      voiceSettings: this.state.voiceSettings,
      voiceChannels: this.state.voiceChannels,
      lastError: this.state.lastError,
      usingFallbackIntents: this.state.usingFallbackIntents
    };
  }

  async configure({ botToken, userId, clientId } = {}) {
    this.loadAuthStore();
    const prevToken = this.config.botToken;

    if (typeof botToken === 'string') {
      this.config.botToken = botToken.trim();
    }
    if (typeof userId === 'string') {
      this.config.userId = userId.trim();
    }

    const extra = {};
    if (typeof clientId === 'string' && clientId.trim()) {
      extra.clientId = clientId.trim();
    }
    this.saveAuthStore(extra);

    const tokenChanged = this.config.botToken !== prevToken;
    if (!this.config.botToken) {
      this.close();
      this.state.lastError = '';
      this.recomputeVoiceView();
      return this.getStatus();
    }

    if (tokenChanged) {
      this.fatalAuthError = false;
      this.allowMembersIntent = true;
      this.state.usingFallbackIntents = false;
      this.close();
      await this.ensureConnected().catch(() => {});
    } else {
      this.recomputeVoiceView();
      if (!this.isConnected()) {
        await this.ensureConnected().catch(() => {});
      }
    }

    return this.getStatus();
  }

  async ensureConnected(waitMs = 4000) {
    this.loadAuthStore();
    if (!this.config.botToken) return false;
    if (this.fatalAuthError) return false;
    if (this.isConnected()) return true;

    if (typeof globalThis.WebSocket !== 'function') {
      this.state.lastError = 'Este entorno Node.js no soporta WebSocket nativo (requiere Node 22+).';
      return false;
    }

    if (!this.ws && !this.connecting) {
      this.#openSocket();
    }

    if (this.isConnected()) return true;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.readyWaiters = this.readyWaiters.filter((w) => w !== done);
        resolve(this.isConnected());
      }, waitMs);

      const done = (ok) => {
        clearTimeout(timer);
        resolve(Boolean(ok));
      };
      this.readyWaiters.push(done);
    });
  }

  #resolveWaiters(ok) {
    const waiters = this.readyWaiters.splice(0, this.readyWaiters.length);
    for (const cb of waiters) {
      try {
        cb(ok);
      } catch {
        // Ignorar
      }
    }
  }

  #clearTimers() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  #sendPayload(op, d) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ op, d }));
    } catch {
      // Ignorar fallo de envío transitorio
    }
  }

  #openSocket() {
    this.#clearTimers();
    this.manualClose = false;
    this.connecting = true;

    const ws = new WebSocket(DISCORD_GATEWAY_URL);
    this.ws = ws;

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      let payload;
      try {
        payload = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }
      this.#handleGatewayPayload(payload);
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      if (!this.state.lastError) {
        this.state.lastError = 'Error de conexión con Discord Gateway.';
      }
    });

    ws.addEventListener('close', (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connecting = false;
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
      this.state.rpcConnected = false;
      this.state.authorized = false;

      const code = Number(event?.code) || 0;
      if (this.manualClose) {
        this.#resolveWaiters(false);
        return;
      }

      if (code === 4004) {
        this.fatalAuthError = true;
        this.state.lastError = 'Bot Token de Discord inválido o revocado.';
        this.#resolveWaiters(false);
        return;
      }

      if (code === 4014 && this.allowMembersIntent) {
        this.allowMembersIntent = false;
        this.state.usingFallbackIntents = true;
        this.state.lastError = 'Server Members Intent desactivado; reconectando en modo básico.';
        this.reconnectTimer = setTimeout(() => this.#openSocket(), 400);
        return;
      }

      if (code === 4014) {
        this.fatalAuthError = true;
        this.state.lastError = 'Discord rechazó los permisos Gateway del bot (código 4014).';
        this.#resolveWaiters(false);
        return;
      }

      this.#resolveWaiters(false);
      this.reconnectAttempts += 1;
      const delayMs = Math.min(30000, 3000 * Math.pow(1.5, Math.min(this.reconnectAttempts, 5)));
      this.reconnectTimer = setTimeout(() => {
        if (!this.manualClose && this.config.botToken && !this.fatalAuthError) {
          this.#openSocket();
        }
      }, delayMs);
    });
  }

  #handleGatewayPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.s === 'number') {
      this.seq = payload.s;
    }

    const op = payload.op;
    if (op === 10) {
      const intervalMs = Math.max(5000, Number(payload.d?.heartbeat_interval) || 41250);
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        this.#sendPayload(1, this.seq);
      }, intervalMs);

      const intents = this.allowMembersIntent
        ? INTENT_GUILDS | INTENT_GUILD_MEMBERS | INTENT_GUILD_VOICE_STATES
        : INTENT_GUILDS | INTENT_GUILD_VOICE_STATES;

      this.#sendPayload(2, {
        token: this.config.botToken,
        intents,
        properties: {
          os: 'windows',
          browser: 'ideadock',
          device: 'ideadock'
        }
      });
      return;
    }

    if (op === 1) {
      this.#sendPayload(1, this.seq);
      return;
    }

    if (op === 7 || op === 9) {
      if (this.ws) {
        try {
          this.ws.close(4000, 'Reconnect requested');
        } catch {
          // Ignorar
        }
      }
      return;
    }

    if (op === 0 && payload.t) {
      this.handleDispatch(payload.t, payload.d);
    }
  }

  handleDispatch(eventName, d) {
    if (!d) return;

    if (eventName === 'READY') {
      this.connecting = false;
      this.reconnectAttempts = 0;
      this.fatalAuthError = false;
      this.botUser = d.user || null;
      this.sessionId = d.session_id || '';
      this.state.rpcConnected = true;
      this.state.authorized = true;
      if (!this.state.usingFallbackIntents) {
        this.state.lastError = '';
      }
      this.recomputeVoiceView();
      this.#resolveWaiters(true);
      return;
    }

    if (eventName === 'GUILD_CREATE') {
      const guildId = String(d.id || '');
      if (!guildId) return;

      const channels = new Map();
      for (const ch of d.channels || []) {
        if (!ch?.id) continue;
        if (ch.type === 2 || ch.type === 13) {
          channels.set(String(ch.id), {
            id: String(ch.id),
            name: ch.name || 'Canal de voz',
            type: ch.type,
            position: Number(ch.position) || 0
          });
        }
      }

      const members = new Map();
      for (const m of d.members || []) {
        const uid = String(m?.user?.id || '');
        if (!uid) continue;
        members.set(uid, {
          user: m.user,
          nick: m.nick || ''
        });
      }

      const voiceStates = new Map();
      for (const vs of d.voice_states || []) {
        const uid = String(vs?.user_id || '');
        if (!uid || !vs.channel_id) continue;
        voiceStates.set(uid, vs);
        if (vs.member?.user?.id) {
          members.set(uid, { user: vs.member.user, nick: vs.member.nick || '' });
        } else if (!members.has(uid)) {
          this.#ensureMemberLoaded(guildId, uid);
        }
      }

      this.guilds.set(guildId, {
        id: guildId,
        name: d.name || 'Servidor',
        channels,
        members,
        voiceStates
      });
      this.recomputeVoiceView();
      return;
    }

    if (eventName === 'GUILD_UPDATE') {
      const existing = this.guilds.get(String(d.id || ''));
      if (existing && d.name) {
        existing.name = d.name;
        this.recomputeVoiceView();
      }
      return;
    }

    if (eventName === 'GUILD_DELETE') {
      this.guilds.delete(String(d.id || ''));
      this.recomputeVoiceView();
      return;
    }

    if (eventName === 'CHANNEL_CREATE' || eventName === 'CHANNEL_UPDATE') {
      const guild = this.guilds.get(String(d.guild_id || ''));
      if (!guild || !d.id) return;
      const cid = String(d.id);
      if (d.type === 2 || d.type === 13) {
        guild.channels.set(cid, {
          id: cid,
          name: d.name || 'Canal de voz',
          type: d.type,
          position: Number(d.position) || 0
        });
      } else {
        guild.channels.delete(cid);
      }
      this.recomputeVoiceView();
      return;
    }

    if (eventName === 'CHANNEL_DELETE') {
      const guild = this.guilds.get(String(d.guild_id || ''));
      if (!guild || !d.id) return;
      guild.channels.delete(String(d.id));
      this.recomputeVoiceView();
      return;
    }

    if (eventName === 'GUILD_MEMBER_ADD' || eventName === 'GUILD_MEMBER_UPDATE') {
      const guild = this.guilds.get(String(d.guild_id || ''));
      const uid = String(d.user?.id || '');
      if (guild && uid) {
        guild.members.set(uid, { user: d.user, nick: d.nick || '' });
        this.recomputeVoiceView();
      }
      return;
    }

    if (eventName === 'VOICE_STATE_UPDATE') {
      const guildId = String(d.guild_id || '');
      const uid = String(d.user_id || '');
      const guild = this.guilds.get(guildId);
      if (!guild || !uid) return;

      if (d.member?.user?.id) {
        guild.members.set(uid, { user: d.member.user, nick: d.member.nick || '' });
      } else if (!guild.members.has(uid) && d.channel_id) {
        this.#ensureMemberLoaded(guildId, uid);
      }

      if (!d.channel_id) {
        guild.voiceStates.delete(uid);
      } else {
        guild.voiceStates.set(uid, d);
      }

      this.recomputeVoiceView();
    }
  }

  async #ensureMemberLoaded(guildId, userId) {
    if (!this.config.botToken || !guildId || !userId) return;
    const key = `${guildId}:${userId}`;
    if (this.memberFetchInFlight.has(key)) return;
    this.memberFetchInFlight.add(key);

    try {
      const headers = { Authorization: `Bot ${this.config.botToken}` };
      let res = await fetch(`${DISCORD_API_BASE}/guilds/${guildId}/members/${userId}`, { headers });
      if (res.ok) {
        const m = await res.json();
        const guild = this.guilds.get(guildId);
        if (guild && m?.user?.id) {
          guild.members.set(userId, { user: m.user, nick: m.nick || '' });
          this.recomputeVoiceView();
          return;
        }
      }

      res = await fetch(`${DISCORD_API_BASE}/users/${userId}`, { headers });
      if (res.ok) {
        const user = await res.json();
        const guild = this.guilds.get(guildId);
        if (guild && user?.id) {
          guild.members.set(userId, { user, nick: '' });
          this.recomputeVoiceView();
        }
      }
    } catch {
      // Ignorar fallo temporal de REST
    } finally {
      this.memberFetchInFlight.delete(key);
    }
  }

  #resolveMemberDisplay(guild, userId) {
    const uid = String(userId || '');
    const m = guild?.members?.get(uid);
    const user = m?.user || null;
    const username = m?.nick || user?.global_name || user?.username || `Usuario ${uid.slice(-4)}`;
    return {
      id: uid,
      username,
      avatarUrl: buildAvatarUrl(user || { id: uid }),
      isBot: Boolean(user?.bot || (this.botUser?.id && uid === this.botUser.id))
    };
  }

  recomputeVoiceView() {
    const allVoiceChannels = [];
    for (const guild of this.guilds.values()) {
      const countByChannel = new Map();
      for (const vs of guild.voiceStates.values()) {
        if (!vs.channel_id) continue;
        countByChannel.set(vs.channel_id, (countByChannel.get(vs.channel_id) || 0) + 1);
      }

      const sortedChannels = [...guild.channels.values()].sort((a, b) => a.position - b.position);
      for (const ch of sortedChannels) {
        allVoiceChannels.push({
          id: ch.id,
          name: ch.name,
          guildId: guild.id,
          guildName: guild.name,
          userCount: countByChannel.get(ch.id) || 0
        });
      }
    }

    let targetGuild = null;
    let targetVs = null;
    const configuredUid = this.config.userId;

    if (configuredUid) {
      for (const guild of this.guilds.values()) {
        const vs = guild.voiceStates.get(configuredUid);
        if (vs?.channel_id) {
          targetGuild = guild;
          targetVs = vs;
          break;
        }
      }
    } else {
      for (const guild of this.guilds.values()) {
        for (const vs of guild.voiceStates.values()) {
          if (!vs?.channel_id) continue;
          const info = this.#resolveMemberDisplay(guild, vs.user_id);
          if (!info.isBot) {
            targetGuild = guild;
            targetVs = vs;
            break;
          }
        }
        if (targetVs) break;
      }
    }

    this.state.voiceChannels = allVoiceChannels;

    if (!targetGuild || !targetVs) {
      this.state.inCall = false;
      this.state.guild = null;
      this.state.channel = null;
      this.state.user = configuredUid ? { id: configuredUid, username: '', avatarUrl: '' } : null;
      this.state.participants = [];
      return;
    }

    const chObj = targetGuild.channels.get(String(targetVs.channel_id));
    const userDisplay = this.#resolveMemberDisplay(targetGuild, targetVs.user_id);

    const participants = [];
    for (const vs of targetGuild.voiceStates.values()) {
      if (String(vs.channel_id) !== String(targetVs.channel_id)) continue;
      const member = this.#resolveMemberDisplay(targetGuild, vs.user_id);
      participants.push({
        id: member.id,
        username: member.username,
        avatarUrl: member.avatarUrl,
        mute: Boolean(vs.mute || vs.self_mute),
        deaf: Boolean(vs.deaf || vs.self_deaf),
        selfMute: Boolean(vs.self_mute),
        selfDeaf: Boolean(vs.self_deaf),
        speaking: false
      });
    }
    participants.sort((a, b) => a.username.localeCompare(b.username, 'es'));

    this.state.inCall = true;
    this.state.guild = { id: targetGuild.id, name: targetGuild.name };
    this.state.channel = {
      id: String(targetVs.channel_id),
      name: chObj?.name || 'Canal de voz',
      guildId: targetGuild.id,
      guildName: targetGuild.name
    };
    this.state.user = {
      id: userDisplay.id,
      username: userDisplay.username,
      avatarUrl: userDisplay.avatarUrl
    };
    this.state.voiceSettings = {
      mute: Boolean(targetVs.mute || targetVs.self_mute),
      deaf: Boolean(targetVs.deaf || targetVs.self_deaf),
      selfMute: Boolean(targetVs.self_mute),
      selfDeaf: Boolean(targetVs.self_deaf)
    };
    this.state.participants = participants;
  }

  async moveToChannel(guildId, channelId) {
    if (!this.config.botToken) {
      throw new Error('Configura el Bot Token de Discord primero.');
    }
    const targetGuildId = String(guildId || this.state.guild?.id || '').trim();
    const targetUserId = String(this.config.userId || this.state.user?.id || '').trim();
    if (!targetGuildId || !targetUserId) {
      throw new Error('Entra primero en un canal de voz o configura tu User ID de Discord.');
    }

    const res = await fetch(
      `${DISCORD_API_BASE}/guilds/${encodeURIComponent(targetGuildId)}/members/${encodeURIComponent(targetUserId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bot ${this.config.botToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ channel_id: channelId || null })
      }
    );

    if (res.status === 403) {
      throw new Error('El bot necesita el permiso "Mover miembros" (Move Members) en ese servidor.');
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.message || `Error HTTP ${res.status} al cambiar canal en Discord.`);
    }

    return this.getStatus();
  }

  async leaveVoice() {
    return this.moveToChannel(this.state.guild?.id, null);
  }

  close() {
    this.manualClose = true;
    this.#clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Closed by client');
      } catch {
        // Ignorar
      }
      this.ws = null;
    }
    this.connecting = false;
    this.state.rpcConnected = false;
    this.state.authorized = false;
    this.#resolveWaiters(false);
  }
}

module.exports = {
  BOT_INVITE_PERMISSIONS,
  DiscordBotClient,
  buildBotInviteUrl
};
