import {
  DEFAULT_TIMEZONE,
  fetchAllCalendars,
  getDemoEvents,
  getWallClockParts,
  zonedWallTimeToDate
} from './ics-parser.js';
import { VoiceController, askAssistant } from './ai-voice.js';
import {
  PcBridge,
  configureDiscordRpc,
  fetchDiscordStatus,
  fetchMediaArtwork,
  fetchPcProcesses,
  killPcProcess,
  openMediaUri,
  sendDiscordAction,
  sendMediaControl
} from './pc-bridge.js';
import {
  addLocalPlaylist,
  disconnectSpotify,
  fetchSpotifyPlaylists,
  handleSpotifyCallback,
  isSpotifyConnected,
  loadLocalPlaylists,
  markPlaylistUsed,
  removeLocalPlaylist,
  startSpotifyLogin
} from './spotify-client.js';
import { PUBLIC_LOCK_HASH, PUBLIC_LOCK_SALT } from './auth-config.js';

const SETTINGS_STORAGE_KEY = 'ideadock_settings_v1';
const NOTES_STORAGE_KEY = 'ideadock_notes_v1';
const DISCORD_CHANNELS_KEY = 'ideadock_discord_channels_v1';
const LOCAL_LOCK_HASH_KEY = 'ideadock_local_lock_hash_v1';
const UNLOCKED_HASH_LOCAL_KEY = 'ideadock_unlocked_hash_v1';
const UNLOCKED_HASH_SESSION_KEY = 'ideadock_unlocked_hash_session_v1';
const AUTO_REFRESH_MS = 5 * 60 * 1000;
const RING_CIRCUMFERENCE = 2 * Math.PI * 48;
const HISTORY_LIMIT = 30;
const TOTAL_SLIDES = 7;
const SLIDE_OVERVIEW = 0;
const SLIDE_MONITOR = 1;
const SLIDE_MUSIC = 2;
const SLIDE_DISCORD = 3;
const SLIDE_PROCESSES = 4;
const SLIDE_AGENDA = 5;
const SLIDE_AI = 6;
const MAX_PROC_ROWS = 80;
const PROTECTED_PROCESS_NAMES = new Set([
  'system', 'idle', 'registry', 'smss', 'csrss', 'wininit', 'winlogon',
  'services', 'lsass', 'fontdrvhost', 'dwm', 'memory compression', 'sihost', 'lsaiso'
]);

const DEFAULT_SETTINGS = {
  APPLE_ICS_URL: '',
  TEAMS_ICS_URL: '',
  LLM_BASE_URL: 'https://openrouter.ai/api/v1',
  LLM_API_KEY: '',
  LLM_MODEL: 'google/gemini-2.5-flash',
  CORS_PROXY_URL: 'https://api.allorigins.win/raw?url=',
  PHONEBOX_ENABLED: false,
  PHONEBOX_URL: '',
  PHONEBOX_TOKEN: '',
  SPOTIFY_CLIENT_ID: '',
  DISCORD_CLIENT_ID: '',
  DISCORD_CLIENT_SECRET: '',
  DISCORD_MUTE_HOTKEY: 'Ctrl+Shift+M',
  DISCORD_DEAF_HOTKEY: 'Ctrl+Shift+D',
  DISCORD_LEAVE_HOTKEY: '',
  TTS_ENABLED: true
};

const state = {
  settings: loadSettings(),
  events: [],
  errors: [],
  filter: 'all',
  isDemoMode: false,
  isSyncing: false,
  lastRenderedMinuteKey: '',
  chatHistory: [],
  allProcesses: [],
  showAllProcesses: false,
  appsOnlyProcesses: false,
  confirmKillPid: null,
  confirmKillTimer: null,
  processesTimerId: null,
  discordTimerId: null,
  discordDemoTimerId: null,
  discordDemoMode: false,
  discordDemoMute: false,
  discordDemoDeaf: false,
  discordDemoSpeakerIdx: 0,
  discordLastStatus: null,
  spotifyPlaylists: [],
  isMediaPlaying: false,
  servicesStarted: false,
  activeSlide: 0,
  pcConnected: false,
  telemetryHistory: {
    cpu: [],
    ram: [],
    disk: [],
    net: [],
    gpu0: [],
    gpu1: []
  },
  currentArtworkId: '',
  currentArtworkUrl: ''
};

const voice = new VoiceController();
const pcBridge = new PcBridge();

const dom = {
  authLockOverlay: document.getElementById('auth-lock-overlay'),
  authLockForm: document.getElementById('auth-lock-form'),
  authPasswordInput: document.getElementById('auth-password-input'),
  authRememberCheck: document.getElementById('auth-remember-check'),
  authErrorMsg: document.getElementById('auth-error-msg'),
  lockNowBtn: document.getElementById('lock-now-btn'),
  clockHm: document.getElementById('clock-hm'),
  clockSec: document.getElementById('clock-sec'),
  dateDisplay: document.getElementById('date-display'),
  countdownPill: document.getElementById('countdown-pill'),
  countdownText: document.getElementById('countdown-text'),
  syncPill: document.getElementById('sync-pill'),
  syncText: document.getElementById('sync-text'),
  pcPill: document.getElementById('pc-pill'),
  pcText: document.getElementById('pc-text'),
  fullscreenBtn: document.getElementById('fullscreen-btn'),
  openSettingsBtn: document.getElementById('open-settings-btn'),
  deckViewport: document.getElementById('deck-viewport'),
  deckPrevBtn: document.getElementById('deck-prev-btn'),
  deckNextBtn: document.getElementById('deck-next-btn'),
  dockTabs: document.querySelectorAll('.dock-tab'),
  ovClockHm: document.getElementById('ov-clock-hm'),
  ovClockSec: document.getElementById('ov-clock-sec'),
  ovDate: document.getElementById('ov-date'),
  ovNextCountdown: document.getElementById('ov-next-countdown'),
  ovAgendaCount: document.getElementById('ov-agenda-count'),
  ovAgendaList: document.getElementById('ov-agenda-list'),
  ovGotoAgenda: document.getElementById('ov-goto-agenda'),
  ovGotoMusic: document.getElementById('ov-goto-music'),
  ovMusicCover: document.getElementById('ov-music-cover'),
  ovMusicCoverFallback: document.getElementById('ov-music-cover-fallback'),
  ovMusicTitle: document.getElementById('ov-music-title'),
  ovMusicArtist: document.getElementById('ov-music-artist'),
  ovMusicStatus: document.getElementById('ov-music-status'),
  ovMusicProgressFill: document.getElementById('ov-music-progress-fill'),
  ovMediaPrev: document.getElementById('ov-media-prev'),
  ovMediaPlay: document.getElementById('ov-media-play'),
  ovPlayIcon: document.getElementById('ov-play-icon'),
  ovPauseIcon: document.getElementById('ov-pause-icon'),
  ovMediaNext: document.getElementById('ov-media-next'),
  ovPcBadge: document.getElementById('ov-pc-badge'),
  ovGotoMonitor: document.getElementById('ov-goto-monitor'),
  ovCpuVal: document.getElementById('ov-cpu-val'),
  ovCpuBar: document.getElementById('ov-cpu-bar'),
  ovRamVal: document.getElementById('ov-ram-val'),
  ovRamBar: document.getElementById('ov-ram-bar'),
  ovGpuVal: document.getElementById('ov-gpu-val'),
  ovGpuBar: document.getElementById('ov-gpu-bar'),
  ovNetVal: document.getElementById('ov-net-val'),
  pcCard: document.getElementById('pc-card'),
  pcCardBadge: document.getElementById('pc-card-badge'),
  pcBatteryBadge: document.getElementById('pc-battery-badge'),
  pcUptime: document.getElementById('pc-uptime'),
  pcDisableBtn: document.getElementById('pc-disable-btn'),
  pcDisabledView: document.getElementById('pc-disabled-view'),
  pcQuickEnableBtn: document.getElementById('pc-quick-enable-btn'),
  pcOpenSettingsBtn: document.getElementById('pc-open-settings-btn'),
  pcOfflineView: document.getElementById('pc-offline-view'),
  pcOnlineView: document.getElementById('pc-online-view'),
  pcRetryBtn: document.getElementById('pc-retry-btn'),
  ringCpu: document.getElementById('ring-cpu'),
  metricCpuVal: document.getElementById('metric-cpu-val'),
  metricCpuSub: document.getElementById('metric-cpu-sub'),
  sparkCpuArea: document.getElementById('spark-cpu-area'),
  sparkCpuLine: document.getElementById('spark-cpu-line'),
  ringRam: document.getElementById('ring-ram'),
  metricRamVal: document.getElementById('metric-ram-val'),
  metricRamSub: document.getElementById('metric-ram-sub'),
  sparkRamArea: document.getElementById('spark-ram-area'),
  sparkRamLine: document.getElementById('spark-ram-line'),
  ringDisk: document.getElementById('ring-disk'),
  metricDiskVal: document.getElementById('metric-disk-val'),
  metricDiskSub: document.getElementById('metric-disk-sub'),
  metricDiskSpace: document.getElementById('metric-disk-space'),
  sparkDiskArea: document.getElementById('spark-disk-area'),
  sparkDiskLine: document.getElementById('spark-disk-line'),
  metricNetSub: document.getElementById('metric-net-sub'),
  metricNetRx: document.getElementById('metric-net-rx'),
  metricNetTx: document.getElementById('metric-net-tx'),
  sparkNetArea: document.getElementById('spark-net-area'),
  sparkNetLine: document.getElementById('spark-net-line'),
  cardGpu0: document.getElementById('card-gpu-0'),
  labelGpu0: document.getElementById('label-gpu-0'),
  ringGpu0: document.getElementById('ring-gpu-0'),
  metricGpu0Val: document.getElementById('metric-gpu0-val'),
  metricGpu0Sub: document.getElementById('metric-gpu0-sub'),
  sparkGpu0Area: document.getElementById('spark-gpu0-area'),
  sparkGpu0Line: document.getElementById('spark-gpu0-line'),
  cardGpu1: document.getElementById('card-gpu-1'),
  labelGpu1: document.getElementById('label-gpu-1'),
  ringGpu1: document.getElementById('ring-gpu-1'),
  metricGpu1Val: document.getElementById('metric-gpu1-val'),
  metricGpu1Sub: document.getElementById('metric-gpu1-sub'),
  sparkGpu1Area: document.getElementById('spark-gpu1-area'),
  sparkGpu1Line: document.getElementById('spark-gpu1-line'),
  topProcessesList: document.getElementById('top-processes-list'),
  gotoProcessesBtn: document.getElementById('goto-processes-btn'),
  mediaAmbientBg: document.getElementById('media-ambient-bg'),
  musicOfflineView: document.getElementById('music-offline-view'),
  musicOfflineMsg: document.getElementById('music-offline-msg'),
  musicQuickEnableBtn: document.getElementById('music-quick-enable-btn'),
  musicOpenSettingsBtn: document.getElementById('music-open-settings-btn'),
  musicOnlineView: document.getElementById('music-online-view'),
  mediaCoverImg: document.getElementById('media-cover-img'),
  mediaCoverFallback: document.getElementById('media-cover-fallback'),
  mediaAppPill: document.getElementById('media-app-pill'),
  mediaEq: document.getElementById('media-eq'),
  mediaStatusBadge: document.getElementById('media-status-badge'),
  mediaTitle: document.getElementById('media-title'),
  mediaArtist: document.getElementById('media-artist'),
  mediaAlbum: document.getElementById('media-album'),
  mediaProgressWrap: document.getElementById('media-progress-wrap'),
  mediaProgressFill: document.getElementById('media-progress-fill'),
  mediaTimeCur: document.getElementById('media-time-cur'),
  mediaTimeDur: document.getElementById('media-time-dur'),
  mediaVolLabel: document.getElementById('media-vol-label'),
  mediaVolSlider: document.getElementById('media-vol-slider'),
  mediaPlayPauseBtn: document.getElementById('media-play-pause-btn'),
  mediaPlayIcon: document.getElementById('media-play-icon'),
  mediaPauseIcon: document.getElementById('media-pause-icon'),
  mediaButtons: document.querySelectorAll('[data-media-action]'),
  spotifyConnectBtn: document.getElementById('spotify-connect-btn'),
  toggleAddPlaylistBtn: document.getElementById('toggle-add-playlist-btn'),
  addPlaylistForm: document.getElementById('add-playlist-form'),
  playlistNameInput: document.getElementById('playlist-name-input'),
  playlistUrlInput: document.getElementById('playlist-url-input'),
  playlistsStrip: document.getElementById('playlists-strip'),
  discordStatusBadge: document.getElementById('discord-status-badge'),
  discordDemoBtn: document.getElementById('discord-demo-btn'),
  discordSetupBtn: document.getElementById('discord-setup-btn'),
  discordGuildName: document.getElementById('discord-guild-name'),
  discordChannelName: document.getElementById('discord-channel-name'),
  discordParticipantsCount: document.getElementById('discord-participants-count'),
  discordParticipants: document.getElementById('discord-participants'),
  discordMuteBtn: document.getElementById('discord-mute-btn'),
  discordMuteLabel: document.getElementById('discord-mute-label'),
  discordDeafBtn: document.getElementById('discord-deaf-btn'),
  discordDeafLabel: document.getElementById('discord-deaf-label'),
  discordLeaveBtn: document.getElementById('discord-leave-btn'),
  toggleAddChannelBtn: document.getElementById('toggle-add-channel-btn'),
  addChannelForm: document.getElementById('add-channel-form'),
  discordChNameInput: document.getElementById('discord-ch-name-input'),
  discordChUrlInput: document.getElementById('discord-ch-url-input'),
  discordChannelsList: document.getElementById('discord-channels-list'),
  discordRpcHint: document.getElementById('discord-rpc-hint'),
  procCountBadge: document.getElementById('proc-count-badge'),
  procRefreshBtn: document.getElementById('proc-refresh-btn'),
  procSearchInput: document.getElementById('proc-search-input'),
  procAppsOnlyBtn: document.getElementById('proc-apps-only-btn'),
  procSortSelect: document.getElementById('proc-sort-select'),
  procOfflineView: document.getElementById('proc-offline-view'),
  procQuickEnableBtn: document.getElementById('proc-quick-enable-btn'),
  procTableWrap: document.getElementById('proc-table-wrap'),
  processesTbody: document.getElementById('processes-tbody'),
  procShowAllWrap: document.getElementById('proc-show-all-wrap'),
  procShowAllBtn: document.getElementById('proc-show-all-btn'),
  demoBadge: document.getElementById('demo-badge'),
  filterPills: document.querySelectorAll('.filter-pill'),
  refreshBtn: document.getElementById('refresh-btn'),
  agendaErrors: document.getElementById('agenda-errors'),
  agendaList: document.getElementById('agenda-list'),
  generateSummaryBtn: document.getElementById('generate-summary-btn'),
  summaryOutput: document.getElementById('summary-output'),
  ttsToggleInput: document.getElementById('tts-toggle-input'),
  clearChatBtn: document.getElementById('clear-chat-btn'),
  micBtn: document.getElementById('mic-btn'),
  micBtnText: document.getElementById('mic-btn-text'),
  micInterim: document.getElementById('mic-interim'),
  chatMessages: document.getElementById('chat-messages'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  chatSendBtn: document.getElementById('chat-send-btn'),
  quickNotes: document.getElementById('quick-notes'),
  notesStatus: document.getElementById('notes-status'),
  clearNotesBtn: document.getElementById('clear-notes-btn'),
  settingsDialog: document.getElementById('settings-dialog'),
  settingsForm: document.getElementById('settings-form'),
  closeSettingsBtn: document.getElementById('close-settings-btn'),
  cancelSettingsBtn: document.getElementById('cancel-settings-btn'),
  cfgAppleUrl: document.getElementById('cfg-apple-url'),
  cfgTeamsUrl: document.getElementById('cfg-teams-url'),
  cfgCorsProxy: document.getElementById('cfg-cors-proxy'),
  cfgLlmBase: document.getElementById('cfg-llm-base'),
  cfgLlmKey: document.getElementById('cfg-llm-key'),
  toggleKeyBtn: document.getElementById('toggle-key-btn'),
  cfgLlmModel: document.getElementById('cfg-llm-model'),
  phoneboxDetails: document.getElementById('phonebox-details'),
  cfgPhoneboxEnabled: document.getElementById('cfg-phonebox-enabled'),
  cfgPhoneboxUrl: document.getElementById('cfg-phonebox-url'),
  cfgPhoneboxToken: document.getElementById('cfg-phonebox-token'),
  integrationsDetails: document.getElementById('integrations-details'),
  cfgSpotifyClientId: document.getElementById('cfg-spotify-client-id'),
  cfgDiscordClientId: document.getElementById('cfg-discord-client-id'),
  cfgDiscordClientSecret: document.getElementById('cfg-discord-client-secret'),
  cfgDiscordMuteHotkey: document.getElementById('cfg-discord-mute-hotkey'),
  cfgDiscordDeafHotkey: document.getElementById('cfg-discord-deaf-hotkey'),
  cfgDiscordLeaveHotkey: document.getElementById('cfg-discord-leave-hotkey'),
  cfgLockPassword: document.getElementById('cfg-lock-password'),
  setLocalLockBtn: document.getElementById('set-local-lock-btn'),
  clearLocalLockBtn: document.getElementById('clear-local-lock-btn'),
  genGithubHashBtn: document.getElementById('gen-github-hash-btn'),
  githubHashBox: document.getElementById('github-hash-box'),
  githubHashOutput: document.getElementById('github-hash-output'),
  loadDemoBtn: document.getElementById('load-demo-btn'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importJsonInput: document.getElementById('import-json-input'),
  toastContainer: document.getElementById('toast-container')
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function sanitizeSettings(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    APPLE_ICS_URL: typeof obj.APPLE_ICS_URL === 'string' ? obj.APPLE_ICS_URL.trim() : '',
    TEAMS_ICS_URL: typeof obj.TEAMS_ICS_URL === 'string' ? obj.TEAMS_ICS_URL.trim() : '',
    LLM_BASE_URL:
      typeof obj.LLM_BASE_URL === 'string' && obj.LLM_BASE_URL.trim()
        ? obj.LLM_BASE_URL.trim()
        : DEFAULT_SETTINGS.LLM_BASE_URL,
    LLM_API_KEY: typeof obj.LLM_API_KEY === 'string' ? obj.LLM_API_KEY.trim() : '',
    LLM_MODEL:
      typeof obj.LLM_MODEL === 'string' && obj.LLM_MODEL.trim()
        ? obj.LLM_MODEL.trim()
        : DEFAULT_SETTINGS.LLM_MODEL,
    CORS_PROXY_URL:
      typeof obj.CORS_PROXY_URL === 'string'
        ? obj.CORS_PROXY_URL.trim()
        : DEFAULT_SETTINGS.CORS_PROXY_URL,
    PHONEBOX_ENABLED: Boolean(obj.PHONEBOX_ENABLED),
    PHONEBOX_URL: typeof obj.PHONEBOX_URL === 'string' ? obj.PHONEBOX_URL.trim() : '',
    PHONEBOX_TOKEN: typeof obj.PHONEBOX_TOKEN === 'string' ? obj.PHONEBOX_TOKEN.trim() : '',
    SPOTIFY_CLIENT_ID: typeof obj.SPOTIFY_CLIENT_ID === 'string' ? obj.SPOTIFY_CLIENT_ID.trim() : '',
    DISCORD_CLIENT_ID: typeof obj.DISCORD_CLIENT_ID === 'string' ? obj.DISCORD_CLIENT_ID.trim() : '',
    DISCORD_CLIENT_SECRET: typeof obj.DISCORD_CLIENT_SECRET === 'string' ? obj.DISCORD_CLIENT_SECRET.trim() : '',
    DISCORD_MUTE_HOTKEY:
      typeof obj.DISCORD_MUTE_HOTKEY === 'string' && obj.DISCORD_MUTE_HOTKEY.trim()
        ? obj.DISCORD_MUTE_HOTKEY.trim()
        : DEFAULT_SETTINGS.DISCORD_MUTE_HOTKEY,
    DISCORD_DEAF_HOTKEY:
      typeof obj.DISCORD_DEAF_HOTKEY === 'string' && obj.DISCORD_DEAF_HOTKEY.trim()
        ? obj.DISCORD_DEAF_HOTKEY.trim()
        : DEFAULT_SETTINGS.DISCORD_DEAF_HOTKEY,
    DISCORD_LEAVE_HOTKEY: typeof obj.DISCORD_LEAVE_HOTKEY === 'string' ? obj.DISCORD_LEAVE_HOTKEY.trim() : '',
    TTS_ENABLED: obj.TTS_ENABLED !== undefined ? Boolean(obj.TTS_ENABLED) : true
  };
}

function saveSettings(nextSettings) {
  state.settings = sanitizeSettings(nextSettings);
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function showToast(message, variant = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${variant === 'error' ? 'is-error' : variant === 'success' ? 'is-success' : ''}`;
  toast.textContent = message;
  dom.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function formatTimeHm(date) {
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: DEFAULT_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
}

function formatDurationShort(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes} min`;
  return `${seconds} s`;
}

function formatTrackTime(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function truncateText(text, maxLen = 32) {
  if (!text || text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function getDayKey(date) {
  const p = getWallClockParts(date, DEFAULT_TIMEZONE);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/* --- Navegación deslizable entre pantallas (cíclica) --- */
function wrapSlideIndex(index) {
  return ((index % TOTAL_SLIDES) + TOTAL_SLIDES) % TOTAL_SLIDES;
}

function syncActiveSlideState(index) {
  const clamped = Math.max(0, Math.min(TOTAL_SLIDES - 1, index));
  const changed = state.activeSlide !== clamped;
  state.activeSlide = clamped;
  document.body.dataset.slide = String(clamped);

  dom.dockTabs.forEach((tab) => {
    const target = Number(tab.dataset.slideTarget);
    tab.classList.toggle('is-active', target === clamped);
  });

  if (changed) {
    if (clamped === SLIDE_PROCESSES && state.settings.PHONEBOX_ENABLED && state.pcConnected) {
      startProcessesSlidePolling();
    } else {
      stopProcessesSlidePolling();
    }

    if (clamped === SLIDE_DISCORD && state.settings.PHONEBOX_ENABLED && !state.discordDemoMode) {
      startDiscordPolling();
    } else {
      stopDiscordPolling();
    }
  }
}

function goToSlide(index, smooth = true) {
  const wrapped = wrapSlideIndex(index);
  const slides = dom.deckViewport.querySelectorAll('.deck-slide');
  const targetSlide = slides[wrapped];
  const width = dom.deckViewport.clientWidth;
  if (targetSlide || width > 0) {
    const targetLeft = targetSlide ? targetSlide.offsetLeft : wrapped * width;
    dom.deckViewport.scrollTo({
      left: targetLeft,
      behavior: smooth ? 'smooth' : 'auto'
    });
  }
  syncActiveSlideState(wrapped);
}

function initDeckNavigation() {
  let scrollRaf = null;
  dom.deckViewport.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      const scrollLeft = dom.deckViewport.scrollLeft;
      const slides = dom.deckViewport.querySelectorAll('.deck-slide');
      let bestIdx = 0;
      let bestDist = Infinity;
      slides.forEach((slide, idx) => {
        const dist = Math.abs(slide.offsetLeft - scrollLeft);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      syncActiveSlideState(bestIdx);
    });
  });

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartSlide = 0;
  let touchAtStartEdge = false;
  let touchAtEndEdge = false;

  dom.deckViewport.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      touchStartSlide = state.activeSlide;
      const sl = dom.deckViewport.scrollLeft;
      const maxScroll = Math.max(0, dom.deckViewport.scrollWidth - dom.deckViewport.clientWidth);
      touchAtStartEdge = sl <= 2;
      touchAtEndEdge = sl >= maxScroll - 2;
    },
    { passive: true }
  );

  dom.deckViewport.addEventListener(
    'touchend',
    (e) => {
      if (e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (Math.abs(dx) <= 48 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;

      const sl = dom.deckViewport.scrollLeft;
      const maxScroll = Math.max(0, dom.deckViewport.scrollWidth - dom.deckViewport.clientWidth);

      if (touchStartSlide === TOTAL_SLIDES - 1 && dx < -48 && (touchAtEndEdge || sl >= maxScroll - 8)) {
        goToSlide(SLIDE_OVERVIEW, true);
      } else if (touchStartSlide === 0 && dx > 48 && (touchAtStartEdge || sl <= 8)) {
        goToSlide(TOTAL_SLIDES - 1, true);
      }
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    goToSlide(state.activeSlide, false);
  });

  dom.dockTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      goToSlide(Number(tab.dataset.slideTarget || 0));
    });
  });

  dom.deckPrevBtn.addEventListener('click', () => goToSlide(state.activeSlide - 1));
  dom.deckNextBtn.addEventListener('click', () => goToSlide(state.activeSlide + 1));

  document.addEventListener('keydown', (e) => {
    if (dom.settingsDialog.open) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowRight') goToSlide(state.activeSlide + 1);
    if (e.key === 'ArrowLeft') goToSlide(state.activeSlide - 1);
  });

  dom.pcPill.addEventListener('click', () => goToSlide(SLIDE_MONITOR));
  dom.gotoProcessesBtn.addEventListener('click', () => goToSlide(SLIDE_PROCESSES));
  dom.ovGotoMonitor.addEventListener('click', () => goToSlide(SLIDE_MONITOR));
  dom.ovGotoAgenda.addEventListener('click', () => goToSlide(SLIDE_AGENDA));
  dom.ovGotoMusic.addEventListener('click', () => goToSlide(SLIDE_MUSIC));

  dom.fullscreenBtn.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      showToast('Pantalla completa no disponible en este navegador.');
    }
  });
}

/* --- Reloj y cuenta atrás --- */
function updateClockAndCountdown() {
  const now = new Date();
  const parts = getWallClockParts(now, DEFAULT_TIMEZONE);

  const hm = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  const sec = `:${String(parts.second).padStart(2, '0')}`;
  dom.clockHm.textContent = hm;
  dom.clockSec.textContent = sec;
  if (dom.ovClockHm) dom.ovClockHm.textContent = hm;
  if (dom.ovClockSec) dom.ovClockSec.textContent = sec;

  const rawDate = new Intl.DateTimeFormat('es-ES', {
    timeZone: DEFAULT_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(now);
  const formattedDate = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
  dom.dateDisplay.textContent = formattedDate;
  if (dom.ovDate) dom.ovDate.textContent = formattedDate;

  updateCountdown(now);

  const minuteKey = `${parts.year}-${parts.month}-${parts.day}-${parts.hour}-${parts.minute}`;
  if (state.lastRenderedMinuteKey && state.lastRenderedMinuteKey !== minuteKey) {
    renderAgenda();
  }
  state.lastRenderedMinuteKey = minuteKey;
}

function updateCountdown(now) {
  const nowMs = now.getTime();
  const todayParts = getWallClockParts(now, DEFAULT_TIMEZONE);
  const tomorrowUtc = new Date(Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day + 1));
  const tomorrowStartMs = zonedWallTimeToDate(
    {
      year: tomorrowUtc.getUTCFullYear(),
      month: tomorrowUtc.getUTCMonth() + 1,
      day: tomorrowUtc.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0
    },
    DEFAULT_TIMEZONE
  ).getTime();

  const timedEvents = state.events.filter((ev) => !ev.isAllDay);
  const activeEvent = timedEvents.find((ev) => nowMs >= ev.start.getTime() && nowMs < ev.end.getTime());

  dom.countdownPill.classList.remove('is-active', 'is-upcoming');
  if (dom.ovNextCountdown) {
    dom.ovNextCountdown.classList.remove('badge-active', 'badge-upcoming', 'badge-finished');
  }

  if (activeEvent) {
    const remaining = activeEvent.end.getTime() - nowMs;
    const text = `En curso · «${truncateText(activeEvent.title, 24)}» (${formatDurationShort(remaining)} rest.)`;
    dom.countdownPill.classList.add('is-active');
    dom.countdownText.textContent = text;
    if (dom.ovNextCountdown) {
      dom.ovNextCountdown.classList.add('badge-active');
      dom.ovNextCountdown.textContent = text;
    }
    return;
  }

  const nextToday = timedEvents.find(
    (ev) => ev.start.getTime() > nowMs && ev.start.getTime() < tomorrowStartMs
  );

  if (nextToday) {
    const untilMs = nextToday.start.getTime() - nowMs;
    const text = `Próxima en ${formatDurationShort(untilMs)} · «${truncateText(nextToday.title, 24)}»`;
    dom.countdownPill.classList.add('is-upcoming');
    dom.countdownText.textContent = text;
    if (dom.ovNextCountdown) {
      dom.ovNextCountdown.classList.add('badge-upcoming');
      dom.ovNextCountdown.textContent = text;
    }
    return;
  }

  if (state.events.length === 0 && !state.settings.APPLE_ICS_URL && !state.settings.TEAMS_ICS_URL && !state.isDemoMode) {
    dom.countdownText.textContent = 'Agenda sin configurar';
    if (dom.ovNextCountdown) {
      dom.ovNextCountdown.classList.add('badge-finished');
      dom.ovNextCountdown.textContent = 'Agenda sin configurar';
    }
    return;
  }

  dom.countdownText.textContent = 'Sin más eventos hoy';
  if (dom.ovNextCountdown) {
    dom.ovNextCountdown.classList.add('badge-finished');
    dom.ovNextCountdown.textContent = 'Sin más eventos hoy';
  }
}

function setSyncStatus(mode, label, title = '') {
  dom.syncPill.classList.remove('is-ok', 'is-syncing', 'is-warn', 'is-error');
  if (mode) dom.syncPill.classList.add(mode);
  dom.syncText.textContent = label;
  if (title) dom.syncPill.title = title;
}

/* --- Agenda --- */
function renderAgendaErrors() {
  if (!state.errors.length) {
    dom.agendaErrors.classList.add('hidden');
    dom.agendaErrors.textContent = '';
    return;
  }
  dom.agendaErrors.classList.remove('hidden');
  dom.agendaErrors.innerHTML = state.errors.map((e) => `<div>• ${escapeHtml(e)}</div>`).join('');
}

function getDayHeadersInfo(now) {
  const todayParts = getWallClockParts(now, DEFAULT_TIMEZONE);
  const days = [];
  for (let offset = 0; offset < 4; offset += 1) {
    const d = new Date(Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day + offset));
    const start = zonedWallTimeToDate(
      { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: 0, minute: 0, second: 0 },
      DEFAULT_TIMEZONE
    );
    const nextD = new Date(Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day + offset + 1));
    const end = zonedWallTimeToDate(
      { year: nextD.getUTCFullYear(), month: nextD.getUTCMonth() + 1, day: nextD.getUTCDate(), hour: 0, minute: 0, second: 0 },
      DEFAULT_TIMEZONE
    );
    const formatted = new Intl.DateTimeFormat('es-ES', {
      timeZone: DEFAULT_TIMEZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'short'
    }).format(start);

    const prefix = offset === 0 ? 'Hoy · ' : offset === 1 ? 'Mañana · ' : '';
    days.push({
      key: getDayKey(start),
      label: `${prefix}${formatted.charAt(0).toUpperCase() + formatted.slice(1)}`,
      isToday: offset === 0,
      startMs: start.getTime(),
      endMs: end.getTime()
    });
  }
  return days;
}

function renderOverviewAgenda() {
  if (!dom.ovAgendaList || !dom.ovAgendaCount) return;

  const now = new Date();
  const nowMs = now.getTime();
  const days = getDayHeadersInfo(now);
  const today = days[0];

  const todayEvents = today
    ? state.events.filter((ev) => ev.end.getTime() > today.startMs && ev.start.getTime() < today.endMs)
    : [];

  let items = todayEvents.filter((ev) => ev.end.getTime() > nowMs);
  let showingUpcomingFallback = false;

  if (todayEvents.length === 0) {
    items = state.events.filter((ev) => ev.end.getTime() > nowMs).slice(0, 4);
    showingUpcomingFallback = items.length > 0;
  } else if (items.length === 0) {
    items = todayEvents.slice(-3);
  }

  const badgeCount = todayEvents.length > 0 ? todayEvents.length : items.length;
  dom.ovAgendaCount.textContent =
    showingUpcomingFallback && badgeCount > 0
      ? `${badgeCount} próximos`
      : `${badgeCount} ${badgeCount === 1 ? 'evento' : 'eventos'}`;

  if (items.length === 0) {
    const hasUrls = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);
    dom.ovAgendaList.innerHTML = hasUrls || state.isDemoMode
      ? '<p class="placeholder-text">Libre por hoy. No quedan eventos pendientes.</p>'
      : '<p class="placeholder-text">Configura tus calendarios en Ajustes para ver tus citas de hoy aquí.</p>';
    return;
  }

  dom.ovAgendaList.innerHTML = items
    .slice(0, 4)
    .map((ev) => {
      const startMs = ev.start.getTime();
      const endMs = ev.end.getTime();
      const isActive = !ev.isAllDay && nowMs >= startMs && nowMs < endMs;
      const isFinished = nowMs >= endMs;
      const timeTxt = ev.isAllDay ? 'Todo el día' : formatTimeHm(ev.start);
      const dayTag = showingUpcomingFallback
        ? ` · ${new Intl.DateTimeFormat('es-ES', { timeZone: DEFAULT_TIMEZONE, weekday: 'short', day: 'numeric' }).format(ev.start)}`
        : '';
      const trailing = isActive ? '<span class="status-badge badge-active">Ahora</span>' : '';
      return `
        <div class="ov-agenda-row source-${escapeHtml(ev.source)} ${isActive ? 'is-active' : ''} ${isFinished ? 'is-finished' : ''}">
          <span class="ov-agenda-dot" aria-hidden="true"></span>
          <span class="ov-agenda-time">${escapeHtml(timeTxt)}</span>
          <span class="ov-agenda-title">${escapeHtml(ev.title)}${escapeHtml(dayTag)}</span>
          ${trailing}
        </div>
      `;
    })
    .join('');
}

function renderAgenda() {
  renderOverviewAgenda();
  dom.demoBadge.classList.toggle('hidden', !state.isDemoMode);
  renderAgendaErrors();

  const filtered = state.events.filter((ev) => state.filter === 'all' || ev.source === state.filter);
  const hasConfiguredSources = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);

  if (!hasConfiguredSources && !state.isDemoMode && state.events.length === 0) {
    dom.agendaList.innerHTML = `
      <div class="empty-state">
        <p>No hay calendarios configurados todavía. Añade tus URLs privadas <code>.ics</code> de Apple o Microsoft Teams en Ajustes, o carga eventos de prueba.</p>
        <div class="empty-state-actions">
          <button type="button" class="primary-btn btn-sm" data-action="open-settings">Abrir Ajustes</button>
          <button type="button" class="secondary-btn btn-sm" data-action="activate-demo">Cargar Modo Demo</button>
        </div>
      </div>
    `;
    return;
  }

  if (filtered.length === 0) {
    dom.agendaList.innerHTML = `
      <div class="empty-state">
        <p>No hay eventos en los próximos 4 días para este filtro.</p>
      </div>
    `;
    return;
  }

  const nowMs = Date.now();
  const days = getDayHeadersInfo(new Date(nowMs));
  const groupsHtml = [];

  for (const day of days) {
    const dayEvents = filtered.filter((ev) => ev.end.getTime() > day.startMs && ev.start.getTime() < day.endMs);
    if (dayEvents.length === 0) continue;

    const cardsHtml = dayEvents
      .map((ev) => {
        const startMs = ev.start.getTime();
        const endMs = ev.end.getTime();
        let statusClass = 'status-upcoming';
        let badgeClass = 'badge-upcoming';
        let statusLabel = 'Próximo';

        if (nowMs >= startMs && nowMs < endMs) {
          statusClass = 'status-active';
          badgeClass = 'badge-active';
          statusLabel = 'En curso';
        } else if (nowMs >= endMs) {
          statusClass = 'status-finished';
          badgeClass = 'badge-finished';
          statusLabel = 'Finalizado';
        }

        const timeBlock = ev.isAllDay
          ? '<span class="event-time-start">Todo el día</span><span class="event-time-end">24h</span>'
          : `<span class="event-time-start">${escapeHtml(formatTimeHm(ev.start))}</span>
             <span class="event-time-end">${escapeHtml(formatTimeHm(ev.end))}</span>`;

        const sourceName = ev.source === 'teams' ? 'Microsoft Teams' : 'Apple Calendar';
        const locationHtml = ev.location
          ? `<span><svg class="inline-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg> ${escapeHtml(ev.location)}</span>`
          : '';
        const linkHtml = isSafeHttpUrl(ev.meetingUrl)
          ? `<a class="join-link" href="${escapeHtml(ev.meetingUrl)}" target="_blank" rel="noopener noreferrer">Unirse ↗</a>`
          : '';

        return `
          <article class="event-card source-${escapeHtml(ev.source)} ${statusClass}">
            <div class="event-time">${timeBlock}</div>
            <div class="event-main">
              <div class="event-title-row">
                <span class="event-title">${escapeHtml(ev.title)}</span>
              </div>
              <div class="event-meta">
                <span class="source-tag ${escapeHtml(ev.source)}">${sourceName}</span>
                ${locationHtml}
              </div>
            </div>
            <div class="event-actions">
              <span class="status-badge ${badgeClass}">${statusLabel}</span>
              ${linkHtml}
            </div>
          </article>
        `;
      })
      .join('');

    groupsHtml.push(`
      <div class="day-group">
        <div class="day-header ${day.isToday ? 'is-today' : ''}">
          <span>${escapeHtml(day.label)}</span>
          <span>${dayEvents.length} ${dayEvents.length === 1 ? 'evento' : 'eventos'}</span>
        </div>
        ${cardsHtml}
      </div>
    `);
  }

  dom.agendaList.innerHTML =
    groupsHtml.join('') ||
    '<div class="empty-state"><p>Sin eventos en el rango de hoy y los próximos 3 días.</p></div>';
}

async function syncCalendars({ forceReal = false } = {}) {
  const hasUrls = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);

  if (state.isDemoMode && !forceReal) {
    state.events = getDemoEvents(new Date());
    state.errors = [];
    setSyncStatus('is-warn', 'Modo Demo', 'Mostrando datos ficticios locales');
    renderAgenda();
    updateCountdown(new Date());
    return;
  }

  if (!hasUrls) {
    state.events = [];
    state.errors = [];
    setSyncStatus('', 'Sin configurar', 'Añade al menos una URL .ics en Ajustes');
    renderAgenda();
    updateCountdown(new Date());
    return;
  }

  if (state.isSyncing) return;
  state.isSyncing = true;
  dom.refreshBtn.classList.add('is-spinning');
  setSyncStatus('is-syncing', 'Sincronizando...', 'Descargando archivos .ics');

  try {
    const result = await fetchAllCalendars({
      appleUrl: state.settings.APPLE_ICS_URL,
      teamsUrl: state.settings.TEAMS_ICS_URL,
      corsProxyUrl: state.settings.CORS_PROXY_URL,
      referenceDate: new Date(),
      timeZone: DEFAULT_TIMEZONE
    });

    state.isDemoMode = false;
    state.events = result.events;
    state.errors = result.errors;

    const timeLabel = formatTimeHm(new Date());
    if (result.errors.length > 0 && result.events.length === 0) {
      setSyncStatus('is-error', 'Error de sincronización', result.errors.join(' | '));
    } else if (result.errors.length > 0) {
      setSyncStatus('is-warn', `Parcial · ${timeLabel}`, result.errors.join(' | '));
    } else {
      const proxyNote = result.usedProxy ? ' (vía proxy CORS)' : '';
      setSyncStatus('is-ok', `Actualizado ${timeLabel}`, `Sincronizado correctamente${proxyNote}`);
    }
  } catch (err) {
    state.errors = [err.message || 'Error al sincronizar los calendarios.'];
    setSyncStatus('is-error', 'Error', err.message || '');
  } finally {
    state.isSyncing = false;
    dom.refreshBtn.classList.remove('is-spinning');
    renderAgenda();
    updateCountdown(new Date());
  }
}

function activateDemoMode() {
  state.isDemoMode = true;
  state.events = getDemoEvents(new Date());
  state.errors = [];
  setSyncStatus('is-warn', 'Modo Demo', 'Mostrando datos de prueba');
  renderAgenda();
  updateCountdown(new Date());
  showToast('Datos de prueba cargados (Modo Demo).', 'success');
}

/* --- IA y Voz --- */
function renderSimpleMarkdown(mdText) {
  const lines = escapeHtml(mdText).split('\n');
  const html = [];
  let inList = false;
  const formatInline = (txt) => txt.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      continue;
    }
    if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      html.push(`<h3>${formatInline(line.replace(/^#{1,3}\s+/, ''))}</h3>`);
    } else if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${formatInline(line.slice(2))}</li>`);
    } else {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      html.push(`<p>${formatInline(line)}</p>`);
    }
  }
  if (inList) html.push('</ul>');
  return html.join('');
}

async function handleGenerateSummary() {
  dom.generateSummaryBtn.disabled = true;
  const labelEl = dom.generateSummaryBtn.querySelector('.btn-label');
  if (labelEl) labelEl.textContent = 'Analizando...';
  dom.summaryOutput.innerHTML = '<p class="placeholder-text">Generando resumen ejecutivo de tu agenda...</p>';

  try {
    const reply = await askAssistant({
      prompt: 'Genera el resumen ejecutivo de hoy con huecos libres, reuniones clave y prioridades del día.',
      events: state.events,
      config: state.settings,
      mode: 'summary'
    });
    dom.summaryOutput.innerHTML = renderSimpleMarkdown(reply);
  } catch (err) {
    dom.summaryOutput.innerHTML = `<p style="color:#FCA5A5;">${escapeHtml(err.message)}</p>`;
  } finally {
    dom.generateSummaryBtn.disabled = false;
    if (labelEl) labelEl.textContent = 'Generar resumen';
  }
}

function appendChatBubble(role, text) {
  const placeholder = dom.chatMessages.querySelector('.placeholder-text');
  if (placeholder) placeholder.remove();

  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${role}`;
  bubble.textContent = text;
  dom.chatMessages.appendChild(bubble);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  return bubble;
}

async function sendChatPrompt(rawPrompt) {
  const prompt = rawPrompt.trim();
  if (!prompt) return;

  appendChatBubble('user', prompt);
  dom.chatInput.value = '';
  dom.chatSendBtn.disabled = true;
  const pendingBubble = appendChatBubble('assistant', 'Pensando...');

  try {
    const reply = await askAssistant({
      prompt,
      events: state.events,
      config: state.settings,
      mode: 'chat',
      history: state.chatHistory
    });

    pendingBubble.textContent = reply;
    state.chatHistory.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
    if (state.chatHistory.length > 12) {
      state.chatHistory = state.chatHistory.slice(-12);
    }

    if (state.settings.TTS_ENABLED) {
      voice.speak(reply);
    }
  } catch (err) {
    pendingBubble.className = 'chat-bubble error';
    pendingBubble.textContent = err.message || 'No se pudo obtener respuesta de la IA.';
  } finally {
    dom.chatSendBtn.disabled = false;
    dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  }
}

/* --- Monitor Visual PC, Música con Carátula y Procesos --- */
function getLevelClass(percent) {
  if (percent >= 85) return 'level-high';
  if (percent >= 60) return 'level-mid';
  return 'level-low';
}

function formatUptime(uptimeSec) {
  const total = Math.max(0, Number(uptimeSec) || 0);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `Encendido ${days}d ${hours}h`;
  if (hours > 0) return `Encendido ${hours}h ${mins}m`;
  return `Encendido ${mins}m`;
}

function updateRingMetric(valEl, ringEl, percent, displayText) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  valEl.textContent = displayText ?? `${clamped}%`;
  const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
  ringEl.style.strokeDashoffset = offset.toFixed(2);
  ringEl.classList.remove('level-low', 'level-mid', 'level-high');
  ringEl.classList.add(getLevelClass(clamped));
}

function pushHistory(key, value) {
  const arr = state.telemetryHistory[key];
  arr.push(Math.min(100, Math.max(0, Number(value) || 0)));
  if (arr.length > HISTORY_LIMIT) {
    arr.shift();
  }
}

function renderSparkline(areaEl, lineEl, values) {
  const pts = values.length === 1 ? [values[0], values[0]] : values;
  if (pts.length < 2) {
    areaEl.setAttribute('d', '');
    lineEl.setAttribute('d', '');
    return;
  }

  const w = 220;
  const h = 56;
  const padY = 4;
  const usableH = h - padY * 2;
  const stepX = w / (pts.length - 1);

  const coords = pts.map((v, idx) => {
    const x = Number((idx * stepX).toFixed(1));
    const y = Number((padY + usableH * (1 - v / 100)).toFixed(1));
    return { x, y };
  });

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h} L 0 ${h} Z`;
  lineEl.setAttribute('d', linePath);
  areaEl.setAttribute('d', areaPath);
}

function clearMediaArtwork() {
  if (state.currentArtworkUrl) {
    URL.revokeObjectURL(state.currentArtworkUrl);
    state.currentArtworkUrl = '';
  }
  state.currentArtworkId = '';
  dom.mediaCoverImg.removeAttribute('src');
  dom.mediaCoverImg.classList.add('hidden');
  dom.mediaCoverFallback.classList.remove('hidden');
  dom.mediaAmbientBg.style.backgroundImage = '';
  dom.mediaAmbientBg.classList.remove('has-art');
  if (dom.ovMusicCover) {
    dom.ovMusicCover.removeAttribute('src');
    dom.ovMusicCover.classList.add('hidden');
  }
  if (dom.ovMusicCoverFallback) {
    dom.ovMusicCoverFallback.classList.remove('hidden');
  }
}

async function syncMediaArtwork(media) {
  if (!media || !media.active || !media.hasArtwork || !media.artworkId) {
    clearMediaArtwork();
    return;
  }
  if (media.artworkId === state.currentArtworkId) return;

  const targetId = media.artworkId;
  const blob = await fetchMediaArtwork(state.settings);
  if (!blob) {
    clearMediaArtwork();
    return;
  }

  const nextUrl = URL.createObjectURL(blob);
  if (state.currentArtworkUrl) {
    URL.revokeObjectURL(state.currentArtworkUrl);
  }
  state.currentArtworkUrl = nextUrl;
  state.currentArtworkId = targetId;

  dom.mediaCoverImg.src = nextUrl;
  dom.mediaCoverImg.classList.remove('hidden');
  dom.mediaCoverFallback.classList.add('hidden');
  dom.mediaAmbientBg.style.backgroundImage = `url("${nextUrl}")`;
  dom.mediaAmbientBg.classList.add('has-art');
  if (dom.ovMusicCover) {
    dom.ovMusicCover.src = nextUrl;
    dom.ovMusicCover.classList.remove('hidden');
  }
  if (dom.ovMusicCoverFallback) {
    dom.ovMusicCoverFallback.classList.add('hidden');
  }
}

function updatePlayPauseIcon(isPlaying) {
  state.isMediaPlaying = Boolean(isPlaying);
  dom.mediaPlayIcon.classList.toggle('hidden', state.isMediaPlaying);
  dom.mediaPauseIcon.classList.toggle('hidden', !state.isMediaPlaying);
  dom.mediaPlayPauseBtn.title = state.isMediaPlaying ? 'Pausar' : 'Reproducir';
  dom.mediaPlayPauseBtn.setAttribute('aria-label', state.isMediaPlaying ? 'Pausar' : 'Reproducir');
  if (dom.ovPlayIcon) dom.ovPlayIcon.classList.toggle('hidden', state.isMediaPlaying);
  if (dom.ovPauseIcon) dom.ovPauseIcon.classList.toggle('hidden', !state.isMediaPlaying);
  if (dom.ovMediaPlay) {
    dom.ovMediaPlay.title = state.isMediaPlaying ? 'Pausar' : 'Reproducir';
    dom.ovMediaPlay.setAttribute('aria-label', state.isMediaPlaying ? 'Pausar' : 'Reproducir');
  }
}

function renderMediaState(media) {
  dom.mediaStatusBadge.classList.remove('badge-active', 'badge-upcoming', 'badge-finished');
  dom.mediaEq.classList.remove('is-playing');
  if (dom.ovMusicStatus) {
    dom.ovMusicStatus.classList.remove('badge-active', 'badge-upcoming', 'badge-finished');
  }

  if (!media || !media.active) {
    dom.mediaStatusBadge.classList.add('badge-finished');
    dom.mediaStatusBadge.textContent = 'Sin reproducción';
    dom.mediaTitle.textContent = 'Sin pista activa';
    dom.mediaArtist.textContent = 'Control global de Windows';
    dom.mediaAlbum.textContent = '';
    dom.mediaAppPill.classList.add('hidden');
    dom.mediaProgressWrap.classList.add('hidden');
    dom.mediaVolLabel.textContent = 'Volumen de la app de música';
    dom.mediaVolSlider.disabled = true;
    if (dom.ovMusicStatus) {
      dom.ovMusicStatus.classList.add('badge-finished');
      dom.ovMusicStatus.textContent = 'Sin reproducción';
    }
    if (dom.ovMusicTitle) dom.ovMusicTitle.textContent = 'Sin pista activa';
    if (dom.ovMusicArtist) dom.ovMusicArtist.textContent = 'Control global de Windows';
    if (dom.ovMusicProgressFill) dom.ovMusicProgressFill.style.width = '0%';
    updatePlayPauseIcon(false);
    clearMediaArtwork();
    return;
  }

  const isPlaying = media.status === 'Playing';
  updatePlayPauseIcon(isPlaying);
  dom.mediaStatusBadge.classList.add(isPlaying ? 'badge-active' : 'badge-upcoming');
  dom.mediaStatusBadge.textContent = isPlaying ? 'Reproduciendo' : 'En pausa';
  dom.mediaEq.classList.toggle('is-playing', isPlaying);

  const title = media.title || 'Multimedia activa';
  const artist = media.artist || 'Artista desconocido';
  dom.mediaTitle.textContent = title;
  dom.mediaArtist.textContent = artist;
  dom.mediaAlbum.textContent = media.album || '';

  if (dom.ovMusicStatus) {
    dom.ovMusicStatus.classList.add(isPlaying ? 'badge-active' : 'badge-upcoming');
    dom.ovMusicStatus.textContent = isPlaying ? 'Reproduciendo' : 'En pausa';
  }
  if (dom.ovMusicTitle) dom.ovMusicTitle.textContent = title;
  if (dom.ovMusicArtist) dom.ovMusicArtist.textContent = media.app ? `${artist} · ${media.app}` : artist;

  if (media.app) {
    dom.mediaAppPill.textContent = media.app;
    dom.mediaAppPill.classList.remove('hidden');
  } else {
    dom.mediaAppPill.classList.add('hidden');
  }

  if (media.durationSec > 0) {
    const pct = Math.min(100, Math.max(0, (media.positionSec / media.durationSec) * 100));
    dom.mediaProgressFill.style.width = `${pct.toFixed(1)}%`;
    if (dom.ovMusicProgressFill) dom.ovMusicProgressFill.style.width = `${pct.toFixed(1)}%`;
    dom.mediaTimeCur.textContent = formatTrackTime(media.positionSec);
    dom.mediaTimeDur.textContent = formatTrackTime(media.durationSec);
    dom.mediaProgressWrap.classList.remove('hidden');
  } else {
    dom.mediaProgressWrap.classList.add('hidden');
    if (dom.ovMusicProgressFill) dom.ovMusicProgressFill.style.width = '0%';
  }

  const appName = media.appProcessName || media.app || 'Música';
  if (media.appAudioFound) {
    const volNum = Number.isFinite(Number(media.appVolume)) ? Number(media.appVolume) : 100;
    dom.mediaVolLabel.textContent = media.appMuted
      ? `Volumen de ${appName} · Silenciado`
      : `Volumen de ${appName} · ${volNum}%`;
    dom.mediaVolSlider.disabled = false;
    if (document.activeElement !== dom.mediaVolSlider) {
      dom.mediaVolSlider.value = media.appMuted ? '0' : String(volNum);
    }
  } else {
    dom.mediaVolLabel.textContent = `Sesión de audio de ${appName} no detectada aún`;
    dom.mediaVolSlider.disabled = true;
  }

  syncMediaArtwork(media);
}

function formatNetRate(kbs) {
  const val = Math.max(0, Number(kbs) || 0);
  if (val >= 1024) return `${(val / 1024).toFixed(1)} MB/s`;
  if (val >= 10) return `${Math.round(val)} KB/s`;
  return `${val.toFixed(1)} KB/s`;
}

function formatGpuSubtext(g) {
  if (!g || !g.available) return 'Sin métricas';
  const parts = [g.name || 'GPU'];
  if (g.memUsedMB !== null && g.memUsedMB !== undefined) {
    if (g.memTotalMB) {
      parts.push(`${(g.memUsedMB / 1024).toFixed(1)}/${(g.memTotalMB / 1024).toFixed(1)} GB`);
    } else if (g.memUsedMB > 0) {
      parts.push(`${g.memUsedMB} MB ${g.memLabel || 'VRAM'}`);
    }
  }
  if (g.tempC !== null && g.tempC !== undefined) {
    parts.push(`${g.tempC}°C`);
  }
  return parts.join(' · ');
}

function renderOverviewPerformance(opts) {
  if (!dom.ovPcBadge) return;
  dom.ovPcBadge.classList.remove('badge-active', 'badge-upcoming', 'badge-finished');

  if (!opts || !opts.online) {
    dom.ovPcBadge.classList.add('badge-finished');
    dom.ovPcBadge.textContent = opts?.disabled ? 'Desactivado' : 'PC offline';
    dom.ovCpuVal.textContent = '--%';
    dom.ovRamVal.textContent = '--%';
    dom.ovGpuVal.textContent = '--%';
    dom.ovNetVal.textContent = '--';
    dom.ovCpuBar.style.width = '0%';
    dom.ovRamBar.style.width = '0%';
    dom.ovGpuBar.style.width = '0%';
    return;
  }

  dom.ovPcBadge.classList.add('badge-active');
  dom.ovPcBadge.textContent = opts.hostname || 'PC activo';
  dom.ovCpuVal.textContent = `${opts.cpuPct}%`;
  dom.ovRamVal.textContent = `${opts.ramPct}%`;
  dom.ovGpuVal.textContent = `${opts.gpuPct}%`;
  dom.ovNetVal.textContent = formatNetRate(opts.netTotalKBs);
  dom.ovCpuBar.style.width = `${Math.min(100, Math.max(0, opts.cpuPct))}%`;
  dom.ovRamBar.style.width = `${Math.min(100, Math.max(0, opts.ramPct))}%`;
  dom.ovGpuBar.style.width = `${Math.min(100, Math.max(0, opts.gpuPct))}%`;
}

function updatePcUi(status) {
  dom.pcCardBadge.classList.remove('badge-active', 'badge-finished');

  if (!status || !status.enabled) {
    state.pcConnected = false;
    stopProcessesSlidePolling();
    dom.pcPill.classList.add('hidden');

    dom.pcCardBadge.classList.add('badge-finished');
    dom.pcCardBadge.textContent = 'Desactivado';
    dom.pcBatteryBadge.classList.add('hidden');
    dom.pcUptime.textContent = '';
    dom.pcDisableBtn.classList.add('hidden');
    dom.pcDisabledView.classList.remove('hidden');
    dom.pcOfflineView.classList.add('hidden');
    dom.pcOnlineView.classList.add('hidden');

    dom.musicOfflineMsg.textContent =
      'Conecta App Dock PC para ver la carátula de Spotify/YouTube/Windows, el progreso de la pista y controlar reproducción y volumen.';
    dom.musicOfflineView.classList.remove('hidden');
    dom.musicOnlineView.classList.add('hidden');
    renderMediaState(null);

    dom.procOfflineView.classList.remove('hidden');
    dom.procTableWrap.classList.add('hidden');
    dom.procCountBadge.textContent = '0 procesos';
    renderOverviewPerformance({ online: false, disabled: true });
    return;
  }

  dom.pcPill.classList.remove('hidden', 'is-online', 'is-offline');
  dom.pcDisabledView.classList.add('hidden');
  dom.pcDisableBtn.classList.remove('hidden');

  if (!status.connected || !status.data) {
    state.pcConnected = false;
    stopProcessesSlidePolling();

    dom.pcPill.classList.add('is-offline');
    dom.pcText.textContent = 'PC Apagado';
    dom.pcPill.title = status.error || 'Sin respuesta del agente local';

    dom.pcCardBadge.classList.add('badge-finished');
    dom.pcCardBadge.textContent = 'PC Apagado';
    dom.pcBatteryBadge.classList.add('hidden');
    dom.pcUptime.textContent = '';
    dom.pcOfflineView.classList.remove('hidden');
    dom.pcOnlineView.classList.add('hidden');

    dom.musicOfflineMsg.textContent = 'PC apagado o sin conexión con App Dock PC.';
    dom.musicOfflineView.classList.remove('hidden');
    dom.musicOnlineView.classList.add('hidden');
    renderMediaState(null);

    dom.procOfflineView.classList.remove('hidden');
    dom.procTableWrap.classList.add('hidden');
    renderOverviewPerformance({ online: false, disabled: false });
    return;
  }

  const wasOffline = !state.pcConnected;
  state.pcConnected = true;

  const d = status.data;
  const cpuPct = Math.round(Number(d.cpu) || 0);
  const ramPct = Math.round(Number(d.ram?.percent) || 0);
  const diskPct = Math.round(Number(d.disk?.activePercent) || 0);
  const rxKBs = Number(d.network?.rxKBs) || 0;
  const txKBs = Number(d.network?.txKBs) || 0;
  const netNorm = Math.min(100, Math.round((Math.log10(1 + rxKBs + txKBs) / Math.log10(1 + 20480)) * 100));

  const gpusList = Array.isArray(d.gpus) && d.gpus.length > 0 ? d.gpus : d.gpu ? [d.gpu] : [];
  const gpu0 = gpusList[0] || { available: false, percent: 0 };
  const gpu1 = gpusList[1] || null;
  const gpu0Pct = gpu0.available ? Math.round(Number(gpu0.percent) || 0) : 0;
  const gpu1Pct = gpu1?.available ? Math.round(Number(gpu1.percent) || 0) : 0;

  dom.pcPill.classList.add('is-online');
  dom.pcText.textContent = `PC · CPU ${cpuPct}% · RAM ${ramPct}%`;
  dom.pcPill.title = `${d.hostname || 'PC'} (${status.latencyMs ?? 0} ms)`;

  dom.pcCardBadge.classList.add('badge-active');
  dom.pcCardBadge.textContent = 'PC Encendido';

  if (d.battery?.present) {
    dom.pcBatteryBadge.classList.remove('hidden', 'badge-active', 'badge-upcoming');
    dom.pcBatteryBadge.classList.add(d.battery.charging ? 'badge-active' : 'badge-upcoming');
    const batIcon = d.battery.charging
      ? '<svg class="inline-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
      : '<svg class="inline-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="6" width="18" height="12" rx="2" ry="2"/><line x1="23" y1="13" x2="23" y2="11"/></svg>';
    dom.pcBatteryBadge.innerHTML = `${batIcon}<span>${escapeHtml(String(d.battery.percent))}%</span>`;
  } else {
    dom.pcBatteryBadge.classList.add('hidden');
  }

  dom.pcUptime.textContent = `${d.hostname || 'Windows'} · ${formatUptime(d.uptimeSec)}`;
  dom.pcOfflineView.classList.add('hidden');
  dom.pcOnlineView.classList.remove('hidden');

  // 1. CPU
  pushHistory('cpu', cpuPct);
  updateRingMetric(dom.metricCpuVal, dom.ringCpu, cpuPct, `${cpuPct}%`);
  dom.metricCpuSub.textContent = `${d.cpuCores || '-'} núcleos · ${d.cpuModel || 'CPU'}`;
  renderSparkline(dom.sparkCpuArea, dom.sparkCpuLine, state.telemetryHistory.cpu);

  // 2. RAM
  pushHistory('ram', ramPct);
  updateRingMetric(dom.metricRamVal, dom.ringRam, ramPct, `${ramPct}%`);
  dom.metricRamSub.textContent = `${d.ram?.usedGB ?? 0} / ${d.ram?.totalGB ?? 0} GB`;
  renderSparkline(dom.sparkRamArea, dom.sparkRamLine, state.telemetryHistory.ram);

  // 3. Disco
  pushHistory('disk', diskPct);
  updateRingMetric(dom.metricDiskVal, dom.ringDisk, diskPct, `${diskPct}%`);
  dom.metricDiskSub.textContent = `L ${d.disk?.readMBs ?? 0} · E ${d.disk?.writeMBs ?? 0} MB/s`;
  const drives = Array.isArray(d.disk?.drives) ? d.disk.drives : [];
  dom.metricDiskSpace.textContent =
    drives.length > 0
      ? drives.map((drv) => `${drv.id} ${drv.freeGB}/${drv.totalGB} GB libres`).join(' · ')
      : 'Almacenamiento';
  renderSparkline(dom.sparkDiskArea, dom.sparkDiskLine, state.telemetryHistory.disk);

  // 4. Wi-Fi / Red
  pushHistory('net', netNorm);
  const wifiLabel = d.network?.ssid
    ? `${d.network.ssid}${d.network.signalPercent !== null && d.network.signalPercent !== undefined ? ` (${d.network.signalPercent}%)` : ''}`
    : d.network?.adapter || 'Red local';
  dom.metricNetSub.textContent = wifiLabel;
  dom.metricNetRx.textContent = formatNetRate(rxKBs);
  dom.metricNetTx.textContent = formatNetRate(txKBs);
  renderSparkline(dom.sparkNetArea, dom.sparkNetLine, state.telemetryHistory.net);

  // 5. GPU 0
  pushHistory('gpu0', gpu0Pct);
  dom.labelGpu0.textContent = gpusList.length > 1 ? 'GPU 0' : 'GPU';
  updateRingMetric(dom.metricGpu0Val, dom.ringGpu0, gpu0Pct, gpu0.available ? `${gpu0Pct}%` : 'N/D');
  dom.metricGpu0Sub.textContent = formatGpuSubtext(gpu0);
  renderSparkline(dom.sparkGpu0Area, dom.sparkGpu0Line, state.telemetryHistory.gpu0);

  // 6. GPU 1 (si existe segunda GPU)
  if (gpu1) {
    dom.cardGpu1.classList.remove('hidden');
    pushHistory('gpu1', gpu1Pct);
    dom.labelGpu1.textContent = 'GPU 1';
    updateRingMetric(dom.metricGpu1Val, dom.ringGpu1, gpu1Pct, gpu1.available ? `${gpu1Pct}%` : 'N/D');
    dom.metricGpu1Sub.textContent = formatGpuSubtext(gpu1);
    renderSparkline(dom.sparkGpu1Area, dom.sparkGpu1Line, state.telemetryHistory.gpu1);
  } else {
    dom.cardGpu1.classList.add('hidden');
  }

  // Top procesos strip
  const topList = Array.isArray(d.topProcesses) ? d.topProcesses : [];
  const totalCount = d.processCount || topList.length;
  dom.gotoProcessesBtn.textContent = `Ver todos (${totalCount}) →`;

  if (topList.length === 0) {
    dom.topProcessesList.innerHTML = '<span class="placeholder-text">Sin datos de procesos.</span>';
  } else {
    dom.topProcessesList.innerHTML = topList
      .map(
        (p) => `
          <div class="top-proc-chip" title="${escapeHtml(p.title || p.name)}">
            <span class="top-proc-name">${escapeHtml(p.name)}</span>
            <span class="top-proc-ram">${escapeHtml(String(p.memMB ?? 0))} MB</span>
          </div>
        `
      )
      .join('');
  }

  // Música
  dom.musicOfflineView.classList.add('hidden');
  dom.musicOnlineView.classList.remove('hidden');
  renderMediaState(d.media);

  // Resumen compacto de rendimiento
  const primaryGpuPct = gpu1?.available ? gpu1Pct : gpu0Pct;
  renderOverviewPerformance({
    online: true,
    hostname: d.hostname || 'PC activo',
    cpuPct,
    ramPct,
    gpuPct: primaryGpuPct,
    netTotalKBs: rxKBs + txKBs
  });

  // Procesos
  dom.procOfflineView.classList.add('hidden');
  dom.procTableWrap.classList.remove('hidden');
  if (wasOffline && state.activeSlide === SLIDE_PROCESSES) {
    startProcessesSlidePolling();
  }
  if (wasOffline && state.activeSlide === SLIDE_DISCORD && !state.discordDemoMode) {
    startDiscordPolling();
  }
}

function refreshPcBridge() {
  if (state.settings.PHONEBOX_ENABLED) {
    pcBridge.start(() => state.settings, updatePcUi);
  } else {
    pcBridge.stop();
    updatePcUi({ enabled: false });
  }
}

function renderProcessesTable() {
  const query = (dom.procSearchInput.value || '').trim().toLowerCase();
  const sortBy = dom.procSortSelect.value || 'memMB';

  let list = state.allProcesses.filter((p) => {
    if (state.appsOnlyProcesses && !(p.title && p.title.trim())) {
      return false;
    }
    if (!query) return true;
    return (
      String(p.name || '').toLowerCase().includes(query) ||
      String(p.pid || '').includes(query) ||
      String(p.title || '').toLowerCase().includes(query)
    );
  });

  list = [...list].sort((a, b) => {
    if (sortBy === 'name') return String(a.name).localeCompare(String(b.name), 'es');
    if (sortBy === 'pid') return (a.pid || 0) - (b.pid || 0);
    if (sortBy === 'cpuPercent') return (b.cpuPercent || 0) - (a.cpuPercent || 0) || (b.memMB || 0) - (a.memMB || 0);
    return (b.memMB || 0) - (a.memMB || 0) || (b.cpuPercent || 0) - (a.cpuPercent || 0);
  });

  dom.procCountBadge.textContent = `${list.length} de ${state.allProcesses.length}`;

  if (list.length === 0) {
    dom.processesTbody.innerHTML =
      '<tr><td colspan="6" style="text-align:center; padding:18px;">No hay procesos que coincidan con el filtro.</td></tr>';
    dom.procShowAllWrap.classList.add('hidden');
    return;
  }

  const isCapped = !query && !state.appsOnlyProcesses && !state.showAllProcesses && list.length > MAX_PROC_ROWS;
  const visibleRows = isCapped ? list.slice(0, MAX_PROC_ROWS) : list;
  const maxMem = Math.max(256, ...state.allProcesses.map((p) => Number(p.memMB) || 0));

  dom.processesTbody.innerHTML = visibleRows
    .map((p) => {
      const cpuVal = Math.min(100, Math.max(0, Number(p.cpuPercent) || 0));
      const memVal = Number(p.memMB) || 0;
      const memBarPct = Math.min(100, Math.max(2, Math.round((memVal / maxMem) * 100)));
      const lowerName = String(p.name || '').toLowerCase();
      const isProtected = Number(p.pid) <= 4 || PROTECTED_PROCESS_NAMES.has(lowerName);
      const isConfirming = state.confirmKillPid === Number(p.pid);

      const actionCell = isProtected
        ? '<span class="proc-sys-tag">Sistema</span>'
        : `<button type="button" class="proc-kill-btn ${isConfirming ? 'is-confirm' : ''}" data-kill-pid="${escapeHtml(String(p.pid))}" data-kill-name="${escapeHtml(p.name)}">${isConfirming ? '¿Seguro?' : 'Cerrar'}</button>`;

      return `
        <tr>
          <td class="proc-name-cell">${escapeHtml(p.name)}</td>
          <td>${escapeHtml(String(p.pid))}</td>
          <td>
            <div class="inline-metric">
              <div class="inline-bar"><div class="inline-bar-fill" style="width:${cpuVal}%"></div></div>
              <span>${escapeHtml(String(cpuVal))}%</span>
            </div>
          </td>
          <td>
            <div class="inline-metric">
              <div class="inline-bar"><div class="inline-bar-fill is-ram" style="width:${memBarPct}%"></div></div>
              <span>${escapeHtml(String(memVal))} MB</span>
            </div>
          </td>
          <td class="proc-title-cell" title="${escapeHtml(p.title || '')}">${escapeHtml(p.title || '—')}</td>
          <td>${actionCell}</td>
        </tr>
      `;
    })
    .join('');

  if (isCapped) {
    dom.procShowAllBtn.textContent = `Mostrar todos (${list.length})`;
    dom.procShowAllWrap.classList.remove('hidden');
  } else {
    dom.procShowAllWrap.classList.add('hidden');
  }
}

async function loadProcessesList() {
  if (!state.settings.PHONEBOX_ENABLED || !state.pcConnected) return;
  dom.procRefreshBtn.classList.add('is-spinning');
  try {
    const res = await fetchPcProcesses(state.settings);
    state.allProcesses = Array.isArray(res.processes) ? res.processes : [];
    renderProcessesTable();
  } catch (err) {
    dom.processesTbody.innerHTML = `<tr><td colspan="6" style="color:#FCA5A5; padding:16px;">${escapeHtml(err.message)}</td></tr>`;
  } finally {
    dom.procRefreshBtn.classList.remove('is-spinning');
  }
}

function startProcessesSlidePolling() {
  loadProcessesList();
  clearInterval(state.processesTimerId);
  state.processesTimerId = setInterval(() => {
    if (state.activeSlide === SLIDE_PROCESSES && state.settings.PHONEBOX_ENABLED && state.pcConnected) {
      loadProcessesList();
    }
  }, 4000);
}

function stopProcessesSlidePolling() {
  if (state.processesTimerId) {
    clearInterval(state.processesTimerId);
    state.processesTimerId = null;
  }
}

function getDefaultPhoneBoxUrl() {
  if (window.location.protocol === 'http:' && window.location.hostname) {
    return `http://${window.location.hostname}:8765`;
  }
  return 'http://localhost:8765';
}

function enablePhoneBoxQuickly() {
  saveSettings({
    ...state.settings,
    PHONEBOX_ENABLED: true,
    PHONEBOX_URL: state.settings.PHONEBOX_URL || getDefaultPhoneBoxUrl()
  });
  refreshPcBridge();
  showToast(`Monitor PC activado (${state.settings.PHONEBOX_URL}).`, 'success');
}

function initPcEvents() {
  dom.pcQuickEnableBtn.textContent = `Activar Monitor PC (${getDefaultPhoneBoxUrl().replace(/^https?:\/\//, '')})`;
  dom.pcQuickEnableBtn.addEventListener('click', enablePhoneBoxQuickly);
  dom.musicQuickEnableBtn.addEventListener('click', enablePhoneBoxQuickly);
  dom.procQuickEnableBtn.addEventListener('click', enablePhoneBoxQuickly);

  const openPhoneBoxSettings = () => {
    openSettingsModal();
    dom.phoneboxDetails.open = true;
  };
  dom.pcOpenSettingsBtn.addEventListener('click', openPhoneBoxSettings);
  dom.musicOpenSettingsBtn.addEventListener('click', openPhoneBoxSettings);

  dom.pcDisableBtn.addEventListener('click', () => {
    saveSettings({ ...state.settings, PHONEBOX_ENABLED: false });
    refreshPcBridge();
    showToast('Monitor PC desactivado.');
  });

  dom.pcRetryBtn.addEventListener('click', () => {
    pcBridge.pollOnce(() => state.settings, updatePcUi);
  });

  dom.mediaButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.mediaAction;
      if (!action) return;
      if (action === 'play_pause') {
        updatePlayPauseIcon(!state.isMediaPlaying);
      }
      btn.disabled = true;
      try {
        const res = await sendMediaControl(state.settings, action);
        if (res?.media) {
          renderMediaState(res.media);
        }
        setTimeout(() => pcBridge.pollOnce(() => state.settings, updatePcUi), 450);
      } catch (err) {
        showToast(err.message || 'No se pudo enviar el control multimedia.', 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });

  dom.mediaVolSlider.addEventListener('input', () => {
    dom.mediaVolLabel.textContent = `Volumen de la app · ${dom.mediaVolSlider.value}%`;
  });

  dom.mediaVolSlider.addEventListener('change', async () => {
    const volume = Number(dom.mediaVolSlider.value);
    dom.mediaVolSlider.disabled = true;
    try {
      const res = await sendMediaControl(state.settings, 'vol_set', { volume });
      if (res?.media) {
        renderMediaState(res.media);
      }
      setTimeout(() => pcBridge.pollOnce(() => state.settings, updatePcUi), 350);
    } catch (err) {
      showToast(err.message || 'No se pudo cambiar el volumen de la app.', 'error');
    } finally {
      dom.mediaVolSlider.disabled = false;
    }
  });

  dom.procRefreshBtn.addEventListener('click', loadProcessesList);
  dom.procSearchInput.addEventListener('input', renderProcessesTable);
  dom.procSortSelect.addEventListener('change', renderProcessesTable);
  dom.procAppsOnlyBtn.addEventListener('click', () => {
    state.appsOnlyProcesses = !state.appsOnlyProcesses;
    dom.procAppsOnlyBtn.classList.toggle('is-active', state.appsOnlyProcesses);
    renderProcessesTable();
  });
  dom.procShowAllBtn.addEventListener('click', () => {
    state.showAllProcesses = true;
    renderProcessesTable();
  });

  dom.processesTbody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-kill-pid]');
    if (!btn) return;
    const pid = Number(btn.dataset.killPid);
    const name = btn.dataset.killName || `PID ${pid}`;

    if (state.confirmKillPid !== pid) {
      state.confirmKillPid = pid;
      clearTimeout(state.confirmKillTimer);
      state.confirmKillTimer = setTimeout(() => {
        if (state.confirmKillPid === pid) {
          state.confirmKillPid = null;
          renderProcessesTable();
        }
      }, 3500);
      renderProcessesTable();
      return;
    }

    clearTimeout(state.confirmKillTimer);
    state.confirmKillPid = null;
    btn.disabled = true;
    btn.textContent = 'Cerrando...';

    try {
      await killPcProcess(state.settings, pid);
      showToast(`Aplicación cerrada: ${name}`, 'success');
      await loadProcessesList();
      pcBridge.pollOnce(() => state.settings, updatePcUi);
    } catch (err) {
      showToast(err.message || `No se pudo cerrar ${name}.`, 'error');
      renderProcessesTable();
    }
  });
}

/* --- Ajustes, Notas, Voz y Agenda Events --- */
function populateSettingsForm() {
  dom.cfgAppleUrl.value = state.settings.APPLE_ICS_URL;
  dom.cfgTeamsUrl.value = state.settings.TEAMS_ICS_URL;
  dom.cfgCorsProxy.value = state.settings.CORS_PROXY_URL;
  dom.cfgLlmBase.value = state.settings.LLM_BASE_URL;
  dom.cfgLlmKey.value = state.settings.LLM_API_KEY;
  dom.cfgLlmModel.value = state.settings.LLM_MODEL;
  dom.cfgPhoneboxEnabled.checked = state.settings.PHONEBOX_ENABLED;
  dom.cfgPhoneboxUrl.value = state.settings.PHONEBOX_URL;
  dom.cfgPhoneboxToken.value = state.settings.PHONEBOX_TOKEN;
  dom.cfgSpotifyClientId.value = state.settings.SPOTIFY_CLIENT_ID;
  dom.cfgDiscordClientId.value = state.settings.DISCORD_CLIENT_ID;
  dom.cfgDiscordClientSecret.value = state.settings.DISCORD_CLIENT_SECRET;
  dom.cfgDiscordMuteHotkey.value = state.settings.DISCORD_MUTE_HOTKEY;
  dom.cfgDiscordDeafHotkey.value = state.settings.DISCORD_DEAF_HOTKEY;
  dom.cfgDiscordLeaveHotkey.value = state.settings.DISCORD_LEAVE_HOTKEY;
  dom.phoneboxDetails.open = state.settings.PHONEBOX_ENABLED;
  dom.integrationsDetails.open = Boolean(
    state.settings.SPOTIFY_CLIENT_ID || state.settings.DISCORD_CLIENT_ID
  );
}

function openSettingsModal() {
  populateSettingsForm();
  if (typeof dom.settingsDialog.showModal === 'function') {
    dom.settingsDialog.showModal();
  } else {
    dom.settingsDialog.setAttribute('open', '');
  }
}

function closeSettingsModal() {
  if (typeof dom.settingsDialog.close === 'function' && dom.settingsDialog.open) {
    dom.settingsDialog.close();
  } else {
    dom.settingsDialog.removeAttribute('open');
  }
}

function initNotes() {
  dom.quickNotes.value = localStorage.getItem(NOTES_STORAGE_KEY) || '';
  let saveTimer = null;

  const persistNotes = () => {
    localStorage.setItem(NOTES_STORAGE_KEY, dom.quickNotes.value);
    dom.notesStatus.textContent = 'Guardado local';
  };

  dom.quickNotes.addEventListener('input', () => {
    dom.notesStatus.textContent = 'Guardando...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNotes, 250);
  });

  dom.quickNotes.addEventListener('blur', persistNotes);

  dom.clearNotesBtn.addEventListener('click', () => {
    if (!dom.quickNotes.value) return;
    dom.quickNotes.value = '';
    persistNotes();
    showToast('Notas rápidas borradas.');
  });
}

function initVoiceAndChat() {
  dom.ttsToggleInput.checked = state.settings.TTS_ENABLED;
  dom.ttsToggleInput.addEventListener('change', () => {
    saveSettings({ ...state.settings, TTS_ENABLED: dom.ttsToggleInput.checked });
    if (!dom.ttsToggleInput.checked) {
      voice.stopSpeaking();
    }
  });

  if (!voice.isRecognitionSupported) {
    dom.micBtn.disabled = true;
    dom.micBtnText.textContent = 'Micrófono no soportado en este navegador';
  }

  dom.micBtn.addEventListener('click', () => {
    if (voice.isListening) {
      voice.stopListening();
      return;
    }

    dom.micInterim.textContent = '';
    dom.micInterim.classList.add('hidden');

    const started = voice.startListening({
      onInterim: (interim) => {
        dom.micInterim.textContent = `«${interim}»`;
        dom.micInterim.classList.remove('hidden');
      },
      onResult: (finalText) => {
        dom.micInterim.classList.add('hidden');
        dom.micInterim.textContent = '';
        sendChatPrompt(finalText);
      },
      onError: (msg) => showToast(msg, 'error'),
      onEnd: () => {
        dom.micBtn.classList.remove('is-listening');
        dom.micBtnText.textContent = 'Pulsa para hablar';
        dom.micInterim.classList.add('hidden');
      }
    });

    if (started) {
      dom.micBtn.classList.add('is-listening');
      dom.micBtnText.textContent = 'Escuchando... (pulsa para detener)';
    }
  });

  dom.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sendChatPrompt(dom.chatInput.value);
  });

  dom.clearChatBtn.addEventListener('click', () => {
    voice.stopSpeaking();
    state.chatHistory = [];
    dom.chatMessages.innerHTML =
      '<p class="placeholder-text">Pregunta por tus reuniones, huecos libres o prepara tu próximo bloque de trabajo.</p>';
  });
}

function initSettingsEvents() {
  dom.openSettingsBtn.addEventListener('click', openSettingsModal);
  dom.closeSettingsBtn.addEventListener('click', closeSettingsModal);
  dom.cancelSettingsBtn.addEventListener('click', closeSettingsModal);

  dom.settingsDialog.addEventListener('click', (e) => {
    if (e.target === dom.settingsDialog) closeSettingsModal();
  });

  dom.toggleKeyBtn.addEventListener('click', () => {
    const isPass = dom.cfgLlmKey.type === 'password';
    dom.cfgLlmKey.type = isPass ? 'text' : 'password';
    dom.toggleKeyBtn.textContent = isPass ? 'Ocultar' : 'Mostrar';
  });

  dom.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    saveSettings({
      ...state.settings,
      APPLE_ICS_URL: dom.cfgAppleUrl.value,
      TEAMS_ICS_URL: dom.cfgTeamsUrl.value,
      CORS_PROXY_URL: dom.cfgCorsProxy.value,
      LLM_BASE_URL: dom.cfgLlmBase.value,
      LLM_API_KEY: dom.cfgLlmKey.value,
      LLM_MODEL: dom.cfgLlmModel.value,
      PHONEBOX_ENABLED: dom.cfgPhoneboxEnabled.checked,
      PHONEBOX_URL: dom.cfgPhoneboxUrl.value,
      PHONEBOX_TOKEN: dom.cfgPhoneboxToken.value,
      SPOTIFY_CLIENT_ID: dom.cfgSpotifyClientId.value,
      DISCORD_CLIENT_ID: dom.cfgDiscordClientId.value,
      DISCORD_CLIENT_SECRET: dom.cfgDiscordClientSecret.value,
      DISCORD_MUTE_HOTKEY: dom.cfgDiscordMuteHotkey.value,
      DISCORD_DEAF_HOTKEY: dom.cfgDiscordDeafHotkey.value,
      DISCORD_LEAVE_HOTKEY: dom.cfgDiscordLeaveHotkey.value
    });

    closeSettingsModal();
    refreshPcBridge();
    if (state.settings.PHONEBOX_ENABLED && state.settings.DISCORD_CLIENT_ID) {
      configureDiscordRpc(state.settings, {
        clientId: state.settings.DISCORD_CLIENT_ID,
        clientSecret: state.settings.DISCORD_CLIENT_SECRET
      }).then(() => {
        if (state.activeSlide === SLIDE_DISCORD) pollDiscordOnce();
      });
    }
    refreshPlaylistsStrip();

    const hasUrls = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);
    await syncCalendars({ forceReal: hasUrls });
    showToast('Ajustes guardados en este navegador.', 'success');
  });

  dom.loadDemoBtn.addEventListener('click', () => {
    closeSettingsModal();
    activateDemoMode();
    goToSlide(SLIDE_AGENDA);
  });

  dom.exportJsonBtn.addEventListener('click', () => {
    const exportPayload = sanitizeSettings({
      APPLE_ICS_URL: dom.cfgAppleUrl.value,
      TEAMS_ICS_URL: dom.cfgTeamsUrl.value,
      LLM_BASE_URL: dom.cfgLlmBase.value,
      LLM_API_KEY: dom.cfgLlmKey.value,
      LLM_MODEL: dom.cfgLlmModel.value,
      CORS_PROXY_URL: dom.cfgCorsProxy.value,
      PHONEBOX_ENABLED: dom.cfgPhoneboxEnabled.checked,
      PHONEBOX_URL: dom.cfgPhoneboxUrl.value,
      PHONEBOX_TOKEN: dom.cfgPhoneboxToken.value,
      SPOTIFY_CLIENT_ID: dom.cfgSpotifyClientId.value,
      DISCORD_CLIENT_ID: dom.cfgDiscordClientId.value,
      DISCORD_CLIENT_SECRET: dom.cfgDiscordClientSecret.value,
      DISCORD_MUTE_HOTKEY: dom.cfgDiscordMuteHotkey.value,
      DISCORD_DEAF_HOTKEY: dom.cfgDiscordDeafHotkey.value,
      DISCORD_LEAVE_HOTKEY: dom.cfgDiscordLeaveHotkey.value,
      TTS_ENABLED: state.settings.TTS_ENABLED
    });

    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ideadock-config.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('Configuración exportada a JSON.', 'success');
  });

  dom.importJsonBtn.addEventListener('click', () => dom.importJsonInput.click());

  dom.importJsonInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Formato JSON inválido.');
      }
      saveSettings(parsed);
      populateSettingsForm();
      dom.ttsToggleInput.checked = state.settings.TTS_ENABLED;
      refreshPcBridge();
      const hasUrls = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);
      await syncCalendars({ forceReal: hasUrls });
      showToast('Configuración importada correctamente.', 'success');
    } catch (err) {
      showToast(`No se pudo importar el JSON: ${err.message}`, 'error');
    } finally {
      dom.importJsonInput.value = '';
    }
  });

  dom.setLocalLockBtn.addEventListener('click', () => {
    const pass = dom.cfgLockPassword.value;
    if (!pass || pass.length < 4) {
      showToast('Usa una contraseña de al menos 4 caracteres.', 'error');
      return;
    }
    const hash = hashPassword(pass);
    localStorage.setItem(LOCAL_LOCK_HASH_KEY, hash);
    localStorage.setItem(UNLOCKED_HASH_LOCAL_KEY, hash);
    dom.cfgLockPassword.value = '';
    updateLockButtonVisibility();
    showToast('Bloqueo activado y recordado en este navegador.', 'success');
  });

  dom.clearLocalLockBtn.addEventListener('click', () => {
    localStorage.removeItem(LOCAL_LOCK_HASH_KEY);
    localStorage.removeItem(UNLOCKED_HASH_LOCAL_KEY);
    sessionStorage.removeItem(UNLOCKED_HASH_SESSION_KEY);
    updateLockButtonVisibility();
    showToast('Bloqueo local eliminado.');
  });

  dom.genGithubHashBtn.addEventListener('click', () => {
    const pass = dom.cfgLockPassword.value;
    if (!pass || pass.length < 4) {
      showToast('Escribe primero la contraseña (mínimo 4 caracteres).', 'error');
      return;
    }
    const hash = hashPassword(pass);
    dom.githubHashOutput.textContent = `export const PUBLIC_LOCK_HASH = '${hash}';`;
    dom.githubHashBox.classList.remove('hidden');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(dom.githubHashOutput.textContent).catch(() => {});
      showToast('Hash generado y copiado al portapapeles.', 'success');
    } else {
      showToast('Hash generado para js/auth-config.js.', 'success');
    }
  });
}

function initAgendaEvents() {
  dom.filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      dom.filterPills.forEach((p) => p.classList.remove('is-active'));
      pill.classList.add('is-active');
      state.filter = pill.dataset.filter || 'all';
      renderAgenda();
    });
  });

  dom.refreshBtn.addEventListener('click', () => {
    const hasUrls = Boolean(state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL);
    syncCalendars({ forceReal: hasUrls });
  });

  dom.agendaList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'open-settings') openSettingsModal();
    else if (action === 'activate-demo') activateDemoMode();
  });

  dom.generateSummaryBtn.addEventListener('click', handleGenerateSummary);
}

/* --- SHA-256 puro en JS (funciona en HTTPS, localhost e IPs HTTP de red local) --- */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(val, bits) {
  return (val >>> bits) | (val << (32 - bits));
}

export function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input));
  const bitLen = bytes.length * 8;
  const withOne = bytes.length + 1;
  const padLen = (64 - ((withOne + 8) % 64)) % 64;
  const totalLen = withOne + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

function hashPassword(password) {
  return sha256Hex(`${PUBLIC_LOCK_SALT}:${password}`);
}

function getActiveLockHash() {
  return (PUBLIC_LOCK_HASH || '').trim() || (localStorage.getItem(LOCAL_LOCK_HASH_KEY) || '').trim();
}

function isUnlocked(activeHash) {
  if (!activeHash) return true;
  return (
    localStorage.getItem(UNLOCKED_HASH_LOCAL_KEY) === activeHash ||
    sessionStorage.getItem(UNLOCKED_HASH_SESSION_KEY) === activeHash
  );
}

function updateLockButtonVisibility() {
  dom.lockNowBtn.classList.toggle('hidden', !getActiveLockHash());
}

function showLockOverlay() {
  dom.authErrorMsg.classList.add('hidden');
  dom.authPasswordInput.value = '';
  dom.authLockOverlay.classList.remove('hidden');
  setTimeout(() => dom.authPasswordInput.focus(), 50);
}

/* --- Playlists Recientes y Rápidas --- */
function renderPlaylistsStrip() {
  const local = loadLocalPlaylists();
  const seen = new Set();
  const merged = [];

  for (const item of [...state.spotifyPlaylists, ...local]) {
    if (!item?.uri || seen.has(item.uri)) continue;
    seen.add(item.uri);
    merged.push(item);
  }

  dom.spotifyConnectBtn.textContent = isSpotifyConnected() ? 'Spotify conectado' : 'Conectar Spotify';

  if (merged.length === 0) {
    dom.playlistsStrip.innerHTML = '<span class="placeholder-text">Añade tus playlists para cambiar con un toque.</span>';
    return;
  }

  dom.playlistsStrip.innerHTML = merged
    .map((pl) => {
      const fallbackSvg =
        pl.kind === 'ytmusic'
          ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
          : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
      const thumb = isSafeHttpUrl(pl.coverUrl)
        ? `<img class="playlist-chip-thumb" src="${escapeHtml(pl.coverUrl)}" alt="">`
        : `<span class="playlist-chip-thumb" aria-hidden="true">${fallbackSvg}</span>`;
      const delBtn = pl.isDefault
        ? ''
        : `<button type="button" class="playlist-chip-del" data-del-playlist="${escapeHtml(pl.id)}" title="Eliminar" aria-label="Eliminar playlist">×</button>`;
      return `
        <div class="playlist-chip" data-play-uri="${escapeHtml(pl.uri)}" data-play-kind="${escapeHtml(pl.kind || 'spotify')}" role="button" tabindex="0">
          ${thumb}
          <span class="playlist-chip-name">${escapeHtml(pl.name)}</span>
          ${delBtn}
        </div>
      `;
    })
    .join('');
}

async function refreshPlaylistsStrip() {
  if (state.settings.SPOTIFY_CLIENT_ID && isSpotifyConnected()) {
    try {
      state.spotifyPlaylists = await fetchSpotifyPlaylists(state.settings.SPOTIFY_CLIENT_ID);
    } catch {
      state.spotifyPlaylists = [];
    }
  } else {
    state.spotifyPlaylists = [];
  }
  renderPlaylistsStrip();
}

function initPlaylistsEvents() {
  handleSpotifyCallback(state.settings.SPOTIFY_CLIENT_ID)
    .then((connected) => {
      if (connected) {
        showToast('Cuenta de Spotify conectada.', 'success');
      }
      refreshPlaylistsStrip();
    })
    .catch((err) => {
      showToast(err.message || 'Error al conectar Spotify.', 'error');
      renderPlaylistsStrip();
    });

  dom.spotifyConnectBtn.addEventListener('click', async () => {
    if (isSpotifyConnected()) {
      disconnectSpotify();
      state.spotifyPlaylists = [];
      renderPlaylistsStrip();
      showToast('Sesión de Spotify desconectada.');
      return;
    }
    if (!state.settings.SPOTIFY_CLIENT_ID) {
      openSettingsModal();
      dom.integrationsDetails.open = true;
      showToast('Introduce tu SPOTIFY_CLIENT_ID en Ajustes → Spotify y Discord.');
      return;
    }
    try {
      await startSpotifyLogin(state.settings.SPOTIFY_CLIENT_ID);
    } catch (err) {
      showToast(err.message || 'No se pudo iniciar sesión en Spotify.', 'error');
    }
  });

  dom.toggleAddPlaylistBtn.addEventListener('click', () => {
    dom.addPlaylistForm.classList.toggle('hidden');
    if (!dom.addPlaylistForm.classList.contains('hidden')) {
      dom.playlistUrlInput.focus();
    }
  });

  dom.addPlaylistForm.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      addLocalPlaylist({
        name: dom.playlistNameInput.value,
        rawUrl: dom.playlistUrlInput.value
      });
      dom.playlistNameInput.value = '';
      dom.playlistUrlInput.value = '';
      dom.addPlaylistForm.classList.add('hidden');
      renderPlaylistsStrip();
      showToast('Playlist guardada.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const handleChipActivate = async (chip) => {
    const uri = chip.dataset.playUri;
    if (!uri) return;
    markPlaylistUsed(uri);
    renderPlaylistsStrip();

    try {
      if (uri.startsWith('spotify:') && isSpotifyConnected() && state.settings.SPOTIFY_CLIENT_ID) {
        const ok = await playSpotifyContext(state.settings.SPOTIFY_CLIENT_ID, uri);
        if (ok) {
          showToast('Cambiando playlist en Spotify...', 'success');
          setTimeout(() => pcBridge.pollOnce(() => state.settings, updatePcUi), 700);
          return;
        }
      }

      if (state.settings.PHONEBOX_ENABLED) {
        await openMediaUri(state.settings, uri);
        showToast('Abriendo playlist en el PC...', 'success');
        setTimeout(() => pcBridge.pollOnce(() => state.settings, updatePcUi), 1200);
      } else {
        showToast('Activa Monitor PC o conecta Spotify para reproducir.', 'error');
      }
    } catch (err) {
      showToast(err.message || 'No se pudo abrir la playlist.', 'error');
    }
  };

  dom.playlistsStrip.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-playlist]');
    if (delBtn) {
      e.stopPropagation();
      removeLocalPlaylist(delBtn.dataset.delPlaylist);
      renderPlaylistsStrip();
      return;
    }
    const chip = e.target.closest('[data-play-uri]');
    if (chip) handleChipActivate(chip);
  });

  dom.playlistsStrip.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const chip = e.target.closest('[data-play-uri]');
      if (chip) {
        e.preventDefault();
        handleChipActivate(chip);
      }
    }
  });
}

/* --- Discord Voz: Participantes hablando en verde, Silenciar/Ensordecer/Salir y Canales --- */
function parseHotkeyString(str) {
  if (!str || typeof str !== 'string') return null;
  const tokens = str.split('+').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 4) return null;

  const vks = [];
  for (const tok of tokens) {
    if (tok === 'ctrl' || tok === 'control') vks.push(0x11);
    else if (tok === 'shift' || tok === 'mayus') vks.push(0x10);
    else if (tok === 'alt') vks.push(0x12);
    else if (/^[a-z0-9]$/.test(tok)) vks.push(tok.toUpperCase().charCodeAt(0));
    else if (/^f([1-9]|1[0-2])$/.test(tok)) vks.push(0x6F + Number(tok.slice(1)));
    else return null;
  }
  return vks;
}

function loadSavedDiscordChannels() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISCORD_CHANNELS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveDiscordChannels(list) {
  localStorage.setItem(DISCORD_CHANNELS_KEY, JSON.stringify(list));
}

function getInitials(name) {
  const clean = String(name || 'U').trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function buildDiscordDemoStatus() {
  const members = [
    { id: 'd1', displayName: 'Tú (Host)', avatarUrl: '', speaking: false, mute: state.discordDemoMute, deaf: state.discordDemoDeaf },
    { id: 'd2', displayName: 'Alex', avatarUrl: '', speaking: false, mute: false, deaf: false },
    { id: 'd3', displayName: 'Lucía', avatarUrl: '', speaking: false, mute: false, deaf: false },
    { id: 'd4', displayName: 'Marcos', avatarUrl: '', speaking: false, mute: true, deaf: false }
  ];
  const activeIdx = state.discordDemoSpeakerIdx % 3;
  if (!(activeIdx === 0 && (state.discordDemoMute || state.discordDemoDeaf))) {
    members[activeIdx].speaking = true;
  }
  return {
    running: true,
    rpcConnected: true,
    authorized: true,
    inCall: true,
    channel: { id: 'demo-ch-1', name: 'General · Squad', guildName: 'Servidor Demo' },
    participants: members,
    voiceSettings: { mute: state.discordDemoMute, deaf: state.discordDemoDeaf },
    voiceChannels: [
      { id: 'demo-ch-1', name: 'General · Squad', guildName: 'Servidor Demo' },
      { id: 'demo-ch-2', name: 'Estudio / Chill', guildName: 'Servidor Demo' },
      { id: 'demo-ch-3', name: 'Ranked Duo', guildName: 'Servidor Demo' }
    ]
  };
}

function renderDiscordUi(status) {
  state.discordLastStatus = status;
  dom.discordStatusBadge.classList.remove('badge-active', 'badge-upcoming', 'badge-finished');

  if (state.discordDemoMode) {
    dom.discordStatusBadge.classList.add('badge-upcoming');
    dom.discordStatusBadge.textContent = 'Vista Demo';
    dom.discordDemoBtn.textContent = 'Salir Demo';
  } else if (!state.settings.PHONEBOX_ENABLED) {
    dom.discordStatusBadge.classList.add('badge-finished');
    dom.discordStatusBadge.textContent = 'Agente PC desactivado';
    dom.discordDemoBtn.textContent = 'Vista Demo';
  } else if (!status?.running) {
    dom.discordStatusBadge.classList.add('badge-finished');
    dom.discordStatusBadge.textContent = 'Discord cerrado';
    dom.discordDemoBtn.textContent = 'Vista Demo';
  } else if (status.authorized && status.inCall) {
    dom.discordStatusBadge.classList.add('badge-active');
    dom.discordStatusBadge.textContent = 'En llamada (RPC)';
    dom.discordDemoBtn.textContent = 'Vista Demo';
  } else {
    dom.discordStatusBadge.classList.add('badge-upcoming');
    dom.discordStatusBadge.textContent = 'Discord activo';
    dom.discordDemoBtn.textContent = 'Vista Demo';
  }

  const muted = Boolean(status?.voiceSettings?.mute);
  const deaf = Boolean(status?.voiceSettings?.deaf);
  dom.discordMuteBtn.classList.toggle('is-active-danger', muted);
  dom.discordMuteLabel.textContent = muted ? 'Silenciado' : 'Silenciar';
  dom.discordDeafBtn.classList.toggle('is-active-danger', deaf);
  dom.discordDeafLabel.textContent = deaf ? 'Ensordecido' : 'Ensordecer';

  if (status?.inCall && status.channel) {
    dom.discordGuildName.textContent = status.channel.guildName || 'Discord';
    dom.discordChannelName.textContent = status.channel.name || 'Canal de voz';
  } else if (status?.running) {
    dom.discordGuildName.textContent = 'Discord Desktop abierto';
    dom.discordChannelName.textContent = status.authorized ? 'No estás en ninguna llamada' : 'Modo atajos globales activo';
  } else {
    dom.discordGuildName.textContent = 'Discord Desktop';
    dom.discordChannelName.textContent = 'Sin llamada detectada';
  }

  const participants = Array.isArray(status?.participants) ? status.participants : [];
  dom.discordParticipantsCount.textContent = `${participants.length} en voz`;

  if (participants.length === 0) {
    const msg = status?.lastError
      ? escapeHtml(status.lastError)
      : 'Cuando estés en una llamada con Discord RPC autorizado (o pulses «Vista Demo»), verás aquí a los participantes brillando en verde al hablar.';
    dom.discordParticipants.innerHTML = `<p class="placeholder-text">${msg}</p>`;
  } else {
    dom.discordParticipants.innerHTML = participants
      .map((u) => {
        const avatar = isSafeHttpUrl(u.avatarUrl)
          ? `<img class="discord-avatar-img" src="${escapeHtml(u.avatarUrl)}" alt="${escapeHtml(u.displayName)}">`
          : `<div class="discord-avatar-initials">${escapeHtml(getInitials(u.displayName))}</div>`;
        const badges = [
          u.mute
            ? '<span class="discord-mini-badge" title="Silenciado"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg></span>'
            : '',
          u.deaf
            ? '<span class="discord-mini-badge" title="Ensordecido"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg></span>'
            : ''
        ].join('');
        return `
          <article class="discord-user-card ${u.speaking ? 'is-speaking' : ''}">
            <div class="discord-avatar-ring ${u.speaking ? 'is-speaking' : ''}">
              ${avatar}
              ${badges ? `<div class="discord-state-badges">${badges}</div>` : ''}
            </div>
            <span class="discord-user-name">${escapeHtml(u.displayName)}</span>
          </article>
        `;
      })
      .join('');
  }

  // Canales RPC + canales favoritos guardados localmente
  const rpcChannels = Array.isArray(status?.voiceChannels) ? status.voiceChannels : [];
  const savedChannels = loadSavedDiscordChannels();
  const curId = status?.channel?.id || '';

  const speakerSvg =
    '<svg class="inline-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
  const pills = [];
  for (const ch of rpcChannels) {
    pills.push(`
      <button type="button" class="discord-channel-pill ${ch.id === curId ? 'is-current' : ''}" data-discord-channel-id="${escapeHtml(ch.id)}">
        <span>${speakerSvg} ${escapeHtml(ch.name)}</span>
        <span style="opacity:.65;font-size:.72em">${escapeHtml(ch.guildName || '')}</span>
      </button>
    `);
  }
  for (const ch of savedChannels) {
    pills.push(`
      <div class="discord-channel-pill" data-discord-channel-url="${escapeHtml(ch.url)}" role="button" tabindex="0">
        <span>${speakerSvg} ${escapeHtml(ch.name)}</span>
        <button type="button" class="playlist-chip-del" data-del-discord-ch="${escapeHtml(ch.id)}" title="Quitar canal">×</button>
      </div>
    `);
  }

  dom.discordChannelsList.innerHTML =
    pills.join('') ||
    '<span class="placeholder-text">Añade tus canales favoritos con «+ Canal» (clic derecho en Discord → Copiar enlace del canal).</span>';
}

async function pollDiscordOnce() {
  if (state.discordDemoMode) {
    renderDiscordUi(buildDiscordDemoStatus());
    return;
  }
  if (!state.settings.PHONEBOX_ENABLED) {
    renderDiscordUi({ running: false, inCall: false, participants: [], voiceSettings: { mute: false, deaf: false } });
    return;
  }
  const st = await fetchDiscordStatus(state.settings);
  if (!state.discordDemoMode) {
    renderDiscordUi(st);
  }
}

function startDiscordPolling() {
  pollDiscordOnce();
  clearInterval(state.discordTimerId);
  state.discordTimerId = setInterval(() => {
    if (state.activeSlide === SLIDE_DISCORD && state.settings.PHONEBOX_ENABLED && !state.discordDemoMode) {
      pollDiscordOnce();
    }
  }, 2000);
}

function stopDiscordPolling() {
  if (state.discordTimerId) {
    clearInterval(state.discordTimerId);
    state.discordTimerId = null;
  }
}

function toggleDiscordDemoMode() {
  state.discordDemoMode = !state.discordDemoMode;
  clearInterval(state.discordDemoTimerId);
  state.discordDemoTimerId = null;

  if (state.discordDemoMode) {
    stopDiscordPolling();
    renderDiscordUi(buildDiscordDemoStatus());
    state.discordDemoTimerId = setInterval(() => {
      state.discordDemoSpeakerIdx += 1;
      if (state.discordDemoMode) renderDiscordUi(buildDiscordDemoStatus());
    }, 1500);
  } else {
    if (state.activeSlide === SLIDE_DISCORD && state.settings.PHONEBOX_ENABLED) {
      startDiscordPolling();
    } else {
      pollDiscordOnce();
    }
  }
}

function initDiscordEvents() {
  renderDiscordUi({ running: false, inCall: false, participants: [], voiceSettings: { mute: false, deaf: false } });

  dom.discordDemoBtn.addEventListener('click', toggleDiscordDemoMode);
  dom.discordSetupBtn.addEventListener('click', () => {
    openSettingsModal();
    dom.integrationsDetails.open = true;
  });

  dom.discordMuteBtn.addEventListener('click', async () => {
    if (state.discordDemoMode) {
      state.discordDemoMute = !state.discordDemoMute;
      renderDiscordUi(buildDiscordDemoStatus());
      return;
    }
    try {
      const hotkey = parseHotkeyString(state.settings.DISCORD_MUTE_HOTKEY);
      const res = await sendDiscordAction(state.settings, 'toggle_mute', hotkey ? { hotkey } : {});
      if (res?.voiceSettings && state.discordLastStatus) {
        renderDiscordUi({ ...state.discordLastStatus, voiceSettings: res.voiceSettings });
      }
      setTimeout(pollDiscordOnce, 300);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  dom.discordDeafBtn.addEventListener('click', async () => {
    if (state.discordDemoMode) {
      state.discordDemoDeaf = !state.discordDemoDeaf;
      renderDiscordUi(buildDiscordDemoStatus());
      return;
    }
    try {
      const hotkey = parseHotkeyString(state.settings.DISCORD_DEAF_HOTKEY);
      const res = await sendDiscordAction(state.settings, 'toggle_deafen', hotkey ? { hotkey } : {});
      if (res?.voiceSettings && state.discordLastStatus) {
        renderDiscordUi({ ...state.discordLastStatus, voiceSettings: res.voiceSettings });
      }
      setTimeout(pollDiscordOnce, 300);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  dom.discordLeaveBtn.addEventListener('click', async () => {
    if (state.discordDemoMode) {
      toggleDiscordDemoMode();
      showToast('Saliste de la llamada demo.');
      return;
    }
    try {
      const hotkey = parseHotkeyString(state.settings.DISCORD_LEAVE_HOTKEY);
      await sendDiscordAction(state.settings, 'leave', hotkey ? { hotkey } : {});
      showToast('Desconectado de la llamada.');
      setTimeout(pollDiscordOnce, 400);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  dom.toggleAddChannelBtn.addEventListener('click', () => {
    dom.addChannelForm.classList.toggle('hidden');
    if (!dom.addChannelForm.classList.contains('hidden')) {
      dom.discordChNameInput.focus();
    }
  });

  dom.addChannelForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = dom.discordChNameInput.value.trim();
    const rawUrl = dom.discordChUrlInput.value.trim();
    const valid = /^(?:discord:\/\/|https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/channels\/)/i.test(rawUrl);
    if (!name || !valid) {
      showToast('Pega un enlace de canal de Discord válido (https://discord.com/channels/...).', 'error');
      return;
    }
    const list = loadSavedDiscordChannels();
    list.push({ id: `dch-${Date.now()}`, name, url: rawUrl });
    saveDiscordChannels(list);
    dom.discordChNameInput.value = '';
    dom.discordChUrlInput.value = '';
    dom.addChannelForm.classList.add('hidden');
    renderDiscordUi(state.discordDemoMode ? buildDiscordDemoStatus() : state.discordLastStatus);
    showToast('Canal de voz añadido.', 'success');
  });

  dom.discordChannelsList.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-discord-ch]');
    if (del) {
      e.stopPropagation();
      const next = loadSavedDiscordChannels().filter((c) => c.id !== del.dataset.delDiscordCh);
      saveDiscordChannels(next);
      renderDiscordUi(state.discordDemoMode ? buildDiscordDemoStatus() : state.discordLastStatus);
      return;
    }

    const rpcBtn = e.target.closest('[data-discord-channel-id]');
    if (rpcBtn) {
      const channelId = rpcBtn.dataset.discordChannelId;
      if (state.discordDemoMode) {
        showToast(`Cambiado a ${rpcBtn.textContent.trim()} (Demo).`);
        return;
      }
      try {
        await sendDiscordAction(state.settings, 'select_channel', { channelId });
        setTimeout(pollDiscordOnce, 400);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const urlBtn = e.target.closest('[data-discord-channel-url]');
    if (urlBtn) {
      const url = urlBtn.dataset.discordChannelUrl;
      try {
        await sendDiscordAction(state.settings, 'select_channel', { url });
        showToast('Cambiando canal en Discord...', 'success');
        setTimeout(pollDiscordOnce, 700);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function applyRemoteConfigFromHash() {
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  if (!rawHash || !rawHash.includes('pb_url=')) return false;

  const params = new URLSearchParams(rawHash);
  const pbUrl = (params.get('pb_url') || '').trim();
  const pbToken = (params.get('pb_token') || '').trim();
  if (!isSafeHttpUrl(pbUrl)) return false;

  saveSettings({
    ...state.settings,
    PHONEBOX_ENABLED: true,
    PHONEBOX_URL: pbUrl.replace(/\/+$/, ''),
    PHONEBOX_TOKEN: pbToken || state.settings.PHONEBOX_TOKEN
  });

  window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
  showToast('Conexión remota con App Dock PC guardada en este dispositivo.', 'success');
  return true;
}

function startAppServices() {
  if (!state.servicesStarted) {
    state.servicesStarted = true;
    initDeckNavigation();
    initNotes();
    initVoiceAndChat();
    initSettingsEvents();
    initAgendaEvents();
    initPcEvents();
    initPlaylistsEvents();
    initDiscordEvents();

    window.addEventListener('hashchange', () => {
      if (applyRemoteConfigFromHash()) {
        refreshPcBridge();
      }
    });

    updateClockAndCountdown();
    setInterval(updateClockAndCountdown, 1000);

    setInterval(() => {
      if (!isUnlocked(getActiveLockHash())) return;
      if (!state.isDemoMode && (state.settings.APPLE_ICS_URL || state.settings.TEAMS_ICS_URL)) {
        syncCalendars({ forceReal: true });
      }
    }, AUTO_REFRESH_MS);
  }

  applyRemoteConfigFromHash();
  syncCalendars();
  refreshPcBridge();
}

function initAuthGate() {
  updateLockButtonVisibility();

  dom.authLockForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const activeHash = getActiveLockHash();
    if (!activeHash) {
      dom.authLockOverlay.classList.add('hidden');
      startAppServices();
      return;
    }

    const enteredHash = hashPassword(dom.authPasswordInput.value);
    if (enteredHash !== activeHash) {
      dom.authErrorMsg.textContent = 'Contraseña incorrecta.';
      dom.authErrorMsg.classList.remove('hidden');
      dom.authPasswordInput.select();
      return;
    }

    dom.authErrorMsg.classList.add('hidden');
    if (dom.authRememberCheck.checked) {
      localStorage.setItem(UNLOCKED_HASH_LOCAL_KEY, activeHash);
      sessionStorage.removeItem(UNLOCKED_HASH_SESSION_KEY);
    } else {
      sessionStorage.setItem(UNLOCKED_HASH_SESSION_KEY, activeHash);
      localStorage.removeItem(UNLOCKED_HASH_LOCAL_KEY);
    }

    dom.authLockOverlay.classList.add('hidden');
    startAppServices();
  });

  dom.lockNowBtn.addEventListener('click', () => {
    localStorage.removeItem(UNLOCKED_HASH_LOCAL_KEY);
    sessionStorage.removeItem(UNLOCKED_HASH_SESSION_KEY);
    pcBridge.stop();
    stopProcessesSlidePolling();
    stopDiscordPolling();
    showLockOverlay();
  });
}

function bootstrap() {
  document.body.dataset.slide = String(state.activeSlide || 0);
  registerServiceWorker();
  initAuthGate();

  const activeHash = getActiveLockHash();
  if (isUnlocked(activeHash)) {
    dom.authLockOverlay.classList.add('hidden');
    startAppServices();
  } else {
    showLockOverlay();
  }
}

bootstrap();
