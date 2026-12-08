const PLAYLISTS_STORAGE_KEY = 'ideadock_playlists_v1';
const SPOTIFY_AUTH_KEY = 'ideadock_spotify_auth_v1';
const SPOTIFY_PKCE_TEMP_KEY = 'ideadock_spotify_pkce_tmp';
const SPOTIFY_PKCE_TTL_MS = 10 * 60 * 1000;
const SPOTIFY_SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-public',
  'playlist-modify-private',
  'user-read-recently-played',
  'user-read-currently-playing',
  'user-modify-playback-state',
  'user-read-playback-state',
  'user-library-read',
  'user-library-modify'
];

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
export function getSpotifyRedirectUri() {
  return `${window.location.origin}${window.location.pathname}`;
}

function clearPkceTemp() {
  try {
    localStorage.removeItem(SPOTIFY_PKCE_TEMP_KEY);
  } catch {
    // Ignorar error de almacenamiento
  }
  try {
    sessionStorage.removeItem(SPOTIFY_PKCE_TEMP_KEY);
  } catch {
    // Ignorar error de almacenamiento
  }
}

function cleanOAuthQueryParams() {
  const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash}`;
  window.history.replaceState({}, document.title, cleanUrl);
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

export function hasSpotifyWriteScopes() {
  try {
    const raw = JSON.parse(localStorage.getItem(SPOTIFY_AUTH_KEY) || 'null');
    const scopeStr = String(raw?.scope || '');
    return scopeStr.includes('user-library-modify') && scopeStr.includes('playlist-modify-private');
  } catch {
    return false;
  }
}

export function disconnectSpotify() {
  localStorage.removeItem(SPOTIFY_AUTH_KEY);
  clearPkceTemp();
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

  const tempPayload = JSON.stringify({
    verifier,
    state,
    clientId: cleanId,
    createdAt: Date.now()
  });
  localStorage.setItem(SPOTIFY_PKCE_TEMP_KEY, tempPayload);
  sessionStorage.setItem(SPOTIFY_PKCE_TEMP_KEY, tempPayload);

  const params = new URLSearchParams({
    client_id: cleanId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    scope: SPOTIFY_SCOPES.join(' ')
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function handleSpotifyCallback(clientId) {
  const params = new URLSearchParams(window.location.search);
  const oauthError = params.get('error');
  if (oauthError) {
    clearPkceTemp();
    cleanOAuthQueryParams();
    throw new Error(`Spotify rechazó la conexión: ${oauthError}.`);
  }

  const code = params.get('code');
  const state = params.get('state');
  if (!code) return false;

  const tempRaw = localStorage.getItem(SPOTIFY_PKCE_TEMP_KEY) || sessionStorage.getItem(SPOTIFY_PKCE_TEMP_KEY);
  clearPkceTemp();

  if (!tempRaw) {
    cleanOAuthQueryParams();
    throw new Error('La sesión de inicio de Spotify expiró. Inténtalo de nuevo.');
  }

  let temp;
  try {
    temp = JSON.parse(tempRaw);
  } catch {
    cleanOAuthQueryParams();
    throw new Error('La sesión de inicio de Spotify expiró. Inténtalo de nuevo.');
  }

  const expired = !temp?.createdAt || Date.now() - Number(temp.createdAt) > SPOTIFY_PKCE_TTL_MS;
  if (expired || temp.state !== state || !temp.verifier) {
    cleanOAuthQueryParams();
    throw new Error('La sesión de inicio de Spotify expiró. Inténtalo de nuevo.');
  }

  const usedClientId = (clientId || temp.clientId || '').trim();
  const body = new URLSearchParams({
    client_id: usedClientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getSpotifyRedirectUri(),
    code_verifier: temp.verifier
  });

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    cleanOAuthQueryParams();
    throw new Error(data.error_description || 'No se pudo completar la conexión con Spotify.');
  }

  localStorage.setItem(
    SPOTIFY_AUTH_KEY,
    JSON.stringify({
      access_token: data.access_token,
      refresh_token: data.refresh_token || '',
      scope: data.scope || SPOTIFY_SCOPES.join(' '),
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000
    })
  );

  cleanOAuthQueryParams();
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
    scope: data.scope || raw.scope || '',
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
  if (!/^spotify:(playlist|album|artist|show):/i.test(uri)) return false;
  const token = await getSpotifyToken(clientId);
  if (!token) return false;

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  };

  const res = await fetch('https://api.spotify.com/v1/me/player/play', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ context_uri: uri })
  });
  if (res.ok || res.status === 204) return true;

  if (res.status === 404) {
    const devRes = await fetch('https://api.spotify.com/v1/me/player/devices', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!devRes.ok) return false;
    const devJson = await devRes.json().catch(() => ({}));
    const devices = Array.isArray(devJson?.devices) ? devJson.devices : [];
    const target =
      devices.find((d) => d?.id && d.is_active) ||
      devices.find((d) => d?.id && d.type === 'Computer') ||
      devices.find((d) => d?.id);
    if (!target?.id) return false;

    const retryRes = await fetch(
      `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(target.id)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({ context_uri: uri })
      }
    );
    return retryRes.ok || retryRes.status === 204;
  }

  return false;
}

export async function seekSpotify(clientId, positionMs) {
  const token = await getSpotifyToken(clientId);
  if (!token) return false;
  const targetMs = Math.max(0, Math.round(Number(positionMs) || 0));
  const res = await fetch(
    `https://api.spotify.com/v1/me/player/seek?position_ms=${targetMs}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  return res.ok || res.status === 204;
}

export async function resolveCurrentSpotifyTrack(clientId, fallbackMeta = {}) {
  const token = await getSpotifyToken(clientId);
  if (!token) return null;
  const headers = { Authorization: `Bearer ${token}` };

  try {
    const curRes = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers });
    if (curRes.status === 200) {
      const curJson = await curRes.json().catch(() => null);
      if (curJson?.item?.id && curJson?.item?.type === 'track') {
        const it = curJson.item;
        return {
          id: it.id,
          uri: it.uri || `spotify:track:${it.id}`,
          name: it.name || '',
          artist: Array.isArray(it.artists) ? it.artists.map((a) => a.name).join(', ') : ''
        };
      }
    }
  } catch {
    // Seguir con búsqueda por metadatos
  }

  const title = String(fallbackMeta?.title || '').trim();
  const artist = String(fallbackMeta?.artist || '').trim();
  if (!title) return null;

  const q = artist ? `${title} ${artist}` : title;
  const searchRes = await fetch(
    `https://api.spotify.com/v1/search?type=track&limit=1&q=${encodeURIComponent(q)}`,
    { headers }
  );
  if (!searchRes.ok) return null;
  const searchJson = await searchRes.json().catch(() => null);
  const first = searchJson?.tracks?.items?.[0];
  if (!first?.id) return null;
  return {
    id: first.id,
    uri: first.uri || `spotify:track:${first.id}`,
    name: first.name || title,
    artist: Array.isArray(first.artists) ? first.artists.map((a) => a.name).join(', ') : artist
  };
}

export async function checkSpotifyTrackLiked(clientId, trackId) {
  if (!trackId) return null;
  const token = await getSpotifyToken(clientId);
  if (!token) return null;
  const res = await fetch(
    `https://api.spotify.com/v1/me/tracks/contains?ids=${encodeURIComponent(trackId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) return null;
  const arr = await res.json().catch(() => null);
  return Array.isArray(arr) ? Boolean(arr[0]) : null;
}

export async function setSpotifyTrackLiked(clientId, trackId, liked) {
  if (!trackId) {
    throw new Error('No se encontró el ID de la canción en Spotify.');
  }
  const token = await getSpotifyToken(clientId);
  if (!token) {
    const err = new Error('Conecta Spotify primero.');
    err.needsReauth = true;
    throw err;
  }

  const res = await fetch(
    `https://api.spotify.com/v1/me/tracks?ids=${encodeURIComponent(trackId)}`,
    {
      method: liked ? 'PUT' : 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  if (res.status === 401 || res.status === 403) {
    const err = new Error('Faltan permisos de biblioteca en Spotify. Reconecta tu cuenta.');
    err.needsReauth = true;
    throw err;
  }
  if (!res.ok) {
    throw new Error(`Spotify respondió HTTP ${res.status}.`);
  }
  return true;
}

export async function fetchWritableSpotifyPlaylists(clientId) {
  const token = await getSpotifyToken(clientId);
  if (!token) return [];
  const headers = { Authorization: `Bearer ${token}` };

  const [meRes, plRes] = await Promise.all([
    fetch('https://api.spotify.com/v1/me', { headers }),
    fetch('https://api.spotify.com/v1/me/playlists?limit=50', { headers })
  ]);

  if (!plRes.ok) {
    if (plRes.status === 401 || plRes.status === 403) {
      const err = new Error('Faltan permisos de playlists en Spotify.');
      err.needsReauth = true;
      throw err;
    }
    throw new Error(`No se pudieron cargar tus playlists (HTTP ${plRes.status}).`);
  }

  const meJson = meRes.ok ? await meRes.json().catch(() => null) : null;
  const myId = meJson?.id || '';
  const plJson = await plRes.json().catch(() => ({}));
  const items = Array.isArray(plJson?.items) ? plJson.items : [];

  return items
    .filter((pl) => pl?.id && (!myId || pl.owner?.id === myId || pl.collaborative))
    .map((pl) => ({
      id: pl.id,
      name: pl.name || 'Playlist',
      trackCount: Number(pl.tracks?.total) || 0,
      coverUrl: pl.images?.[0]?.url || ''
    }));
}

export async function addTrackToSpotifyPlaylist(clientId, playlistId, trackUri) {
  if (!playlistId || !trackUri) {
    throw new Error('Falta la playlist o la canción para añadir.');
  }
  const token = await getSpotifyToken(clientId);
  if (!token) {
    const err = new Error('Conecta Spotify primero.');
    err.needsReauth = true;
    throw err;
  }

  const res = await fetch(
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ uris: [trackUri] })
    }
  );
  if (res.status === 401 || res.status === 403) {
    const err = new Error('Faltan permisos para modificar playlists. Reconecta Spotify.');
    err.needsReauth = true;
    throw err;
  }
  if (!res.ok) {
    throw new Error(`No se pudo añadir a la playlist (HTTP ${res.status}).`);
  }
  return true;
}
