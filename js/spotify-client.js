const PLAYLISTS_STORAGE_KEY = 'ideadock_playlists_v1';
const SPOTIFY_AUTH_KEY = 'ideadock_spotify_auth_v1';
const SPOTIFY_PKCE_TEMP_KEY = 'ideadock_spotify_pkce_tmp';

const DEFAULT_PLAYLISTS = [
  {
    id: 'default-liked',
    name: 'Tus Me Gusta',
    uri: 'spotify:collection:tracks',
    coverUrl: '',
    kind: 'spotify',
    isDefault: true
  }
];

/**
 * Valida y normaliza una URL o URI de playlist de Spotify o YouTube Music.
 */
export function parsePlaylistUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^spotify:(playlist|album|collection):[A-Za-z0-9_:-]+$/i.test(trimmed)) {
    return { uri: trimmed, kind: 'spotify', labelHint: 'Playlist de Spotify' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase();
  if (host === 'open.spotify.com') {
    const m = /^\/(?:intl-[a-z-]+\/)?(playlist|album|artist|show)\/([A-Za-z0-9]+)/i.exec(parsed.pathname);
    if (!m) return null;
    const type = m[1].toLowerCase();
    const id = m[2];
    return {
      uri: `spotify:${type}:${id}`,
      kind: 'spotify',
      labelHint: type === 'album' ? 'Álbum de Spotify' : 'Playlist de Spotify'
    };
  }

  if (host === 'music.youtube.com') {
    if (!parsed.searchParams.get('list') && !parsed.searchParams.get('v')) return null;
    return {
      uri: parsed.toString(),
      kind: 'ytmusic',
      labelHint: 'YouTube Music'
    };
  }

  return null;
}

export function loadLocalPlaylists() {
  try {
    const raw = localStorage.getItem(PLAYLISTS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_PLAYLISTS];
    const list = JSON.parse(raw);
    if (!Array.isArray(list) || list.length === 0) return [...DEFAULT_PLAYLISTS];
    return list;
  } catch {
    return [...DEFAULT_PLAYLISTS];
  }
}

export function saveLocalPlaylists(list) {
  localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(list));
}

export function addLocalPlaylist({ name, rawUrl }) {
  const parsed = parsePlaylistUrl(rawUrl);
  if (!parsed) {
    throw new Error('Enlace no válido. Pega una URL de open.spotify.com, spotify:playlist:... o music.youtube.com.');
  }

  const list = loadLocalPlaylists();
  const cleanName = (name || '').trim() || parsed.labelHint;
  const existingIdx = list.findIndex((item) => item.uri === parsed.uri);
  const entry = {
    id: `pl-${Date.now()}`,
    name: cleanName,
    uri: parsed.uri,
    coverUrl: '',
    kind: parsed.kind,
    isDefault: false
  };

  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
  }
  list.unshift(entry);
  saveLocalPlaylists(list);
  return list;
}

export function removeLocalPlaylist(id) {
  const next = loadLocalPlaylists().filter((item) => item.id !== id);
  saveLocalPlaylists(next.length > 0 ? next : [...DEFAULT_PLAYLISTS]);
  return loadLocalPlaylists();
}

export function markPlaylistUsed(uri) {
  const list = loadLocalPlaylists();
  const idx = list.findIndex((item) => item.uri === uri);
  if (idx > 0) {
    const [item] = list.splice(idx, 1);
    list.unshift(item);
    saveLocalPlaylists(list);
  }
  return list;
}

/* --- Spotify Web API PKCE (Opcional, 100% estático en el navegador) --- */
function getRedirectUri() {
  return `${window.location.origin}${window.location.pathname}`;
}

function randomVerifier(length = 64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

function base64UrlEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function isSpotifyConnected() {
  try {
    const raw = JSON.parse(localStorage.getItem(SPOTIFY_AUTH_KEY) || 'null');
    return Boolean(raw?.access_token);
  } catch {
    return false;
  }
}

export function disconnectSpotify() {
  localStorage.removeItem(SPOTIFY_AUTH_KEY);
  sessionStorage.removeItem(SPOTIFY_PKCE_TEMP_KEY);
}

export async function startSpotifyLogin(clientId) {
  const cleanId = (clientId || '').trim();
  if (!cleanId) {
    throw new Error('Configura tu SPOTIFY_CLIENT_ID en Ajustes primero.');
  }
  if (!window.crypto?.subtle) {
    throw new Error('Spotify OAuth PKCE requiere abrir la web en HTTPS o localhost.');
  }

  const verifier = randomVerifier(64);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(digest);
  const state = randomVerifier(16);

  sessionStorage.setItem(SPOTIFY_PKCE_TEMP_KEY, JSON.stringify({ verifier, state, clientId: cleanId }));

  const params = new URLSearchParams({
    client_id: cleanId,
    response_type: 'code',
    redirect_uri: getRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    scope: 'playlist-read-private playlist-read-collaborative user-read-recently-played user-modify-playback-state user-read-playback-state'
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function handleSpotifyCallback(clientId) {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  if (!code) return false;

  const tempRaw = sessionStorage.getItem(SPOTIFY_PKCE_TEMP_KEY);
  if (!tempRaw) return false;

  let temp;
  try {
    temp = JSON.parse(tempRaw);
  } catch {
    return false;
  }

  if (temp.state !== state) return false;
  sessionStorage.removeItem(SPOTIFY_PKCE_TEMP_KEY);

  const usedClientId = (clientId || temp.clientId || '').trim();
  const body = new URLSearchParams({
    client_id: usedClientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri(),
    code_verifier: temp.verifier
  });

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || 'No se pudo completar la conexión con Spotify.');
  }

  localStorage.setItem(
    SPOTIFY_AUTH_KEY,
    JSON.stringify({
      access_token: data.access_token,
      refresh_token: data.refresh_token || '',
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000
    })
  );

  const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash}`;
  window.history.replaceState({}, document.title, cleanUrl);
  return true;
}

export async function getSpotifyToken(clientId) {
  const cleanId = (clientId || '').trim();
  const raw = JSON.parse(localStorage.getItem(SPOTIFY_AUTH_KEY) || 'null');
  if (!raw?.access_token) return null;

  if (Date.now() < (raw.expires_at || 0) - 60000) {
    return raw.access_token;
  }

  if (!raw.refresh_token || !cleanId) {
    disconnectSpotify();
    return null;
  }

  const body = new URLSearchParams({
    client_id: cleanId,
    grant_type: 'refresh_token',
    refresh_token: raw.refresh_token
  });

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    disconnectSpotify();
    return null;
  }

  const next = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || raw.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
  localStorage.setItem(SPOTIFY_AUTH_KEY, JSON.stringify(next));
  return next.access_token;
}

export async function fetchSpotifyPlaylists(clientId) {
  const token = await getSpotifyToken(clientId);
  if (!token) return [];

  const headers = { Authorization: `Bearer ${token}` };
  const [recentRes, ownRes] = await Promise.allSettled([
    fetch('https://api.spotify.com/v1/me/player/recently-played?limit=25', { headers }),
    fetch('https://api.spotify.com/v1/me/playlists?limit=20', { headers })
  ]);

  const byUri = new Map();

  if (ownRes.status === 'fulfilled' && ownRes.value.ok) {
    const ownJson = await ownRes.value.json();
    for (const pl of ownJson.items || []) {
      if (!pl?.uri) continue;
      byUri.set(pl.uri, {
        id: `sp-${pl.id}`,
        name: pl.name || 'Playlist',
        uri: pl.uri,
        coverUrl: pl.images?.[0]?.url || '',
        kind: 'spotify',
        recentOrder: 999,
        isDefault: true
      });
    }
  }

  if (recentRes.status === 'fulfilled' && recentRes.value.ok) {
    const recJson = await recentRes.value.json();
    let order = 0;
    for (const entry of recJson.items || []) {
      const ctxUri = entry?.context?.uri;
      if (!ctxUri || !ctxUri.startsWith('spotify:playlist:')) continue;
      if (byUri.has(ctxUri)) {
        const existing = byUri.get(ctxUri);
        if (existing.recentOrder > order) existing.recentOrder = order;
      } else {
        byUri.set(ctxUri, {
          id: `sp-rec-${ctxUri}`,
          name: entry?.track?.album?.name ? `Reciente · ${entry.track.album.name}` : 'Playlist reciente',
          uri: ctxUri,
          coverUrl: entry?.track?.album?.images?.[0]?.url || '',
          kind: 'spotify',
          recentOrder: order,
          isDefault: true
        });
      }
      order += 1;
    }
  }

  return [...byUri.values()].sort((a, b) => a.recentOrder - b.recentOrder);
}

export async function playSpotifyContext(clientId, uri) {
  const token = await getSpotifyToken(clientId);
  if (!token) return false;
  const res = await fetch('https://api.spotify.com/v1/me/player/play', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ context_uri: uri })
  });
  return res.ok || res.status === 204;
}
