const LYRICS_CACHE_LIMIT = 30;
const lyricsCache = new Map();

export function cleanTrackTitle(title) {
  return String(title || '')
    .replace(/\s*\((?:feat\.|ft\.|with|prod\.|remaster(?:ed)?|live|deluxe|version|edit|radio edit|explicit|clean)[^)]*\)/gi, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s+-\s+(?:remaster(?:ed)?|live|single|radio edit|version|bonus).*$/i, '')
    .trim();
}

export function cleanArtistName(artist) {
  const raw = String(artist || '').trim();
  if (!raw) return '';
  return raw.split(/\s*(?:,|&|feat\.|ft\.| x |;)\s*/i)[0].trim() || raw;
}

export function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const entries = [];
  const lines = lrcText.split(/\r?\n/);

  for (const rawLine of lines) {
    const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    const timestamps = [];
    let match;
    while ((match = timeRegex.exec(rawLine)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
      timestamps.push(mins * 60 + secs + frac);
    }
    if (timestamps.length === 0) continue;

    const text = rawLine.replace(timeRegex, '').trim();
    for (const timeSec of timestamps) {
      entries.push({ timeSec, text: text || '...' });
    }
  }

  entries.sort((a, b) => a.timeSec - b.timeSec);
  return entries;
}

function cacheSet(key, val) {
  if (lyricsCache.has(key)) {
    lyricsCache.delete(key);
  } else if (lyricsCache.size >= LYRICS_CACHE_LIMIT) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest !== undefined) lyricsCache.delete(oldest);
  }
  lyricsCache.set(key, val);
}

function normalizeCandidate(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.syncedLyrics) {
    const lines = parseLrc(item.syncedLyrics);
    if (lines.length > 0) {
      return {
        found: true,
        synced: true,
        lines,
        plain: item.plainLyrics || lines.map((l) => l.text).join('\n'),
        source: 'lrclib'
      };
    }
  }
  if (item.plainLyrics && String(item.plainLyrics).trim()) {
    return {
      found: true,
      synced: false,
      lines: [],
      plain: String(item.plainLyrics).trim(),
      source: 'lrclib'
    };
  }
  return null;
}

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json().catch(() => null);
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLyricsForTrack({ title, artist, album = '', durationSec = 0 }) {
  const rawTitle = String(title || '').trim();
  const rawArtist = String(artist || '').trim();
  if (!rawTitle) {
    return { found: false, synced: false, lines: [], plain: '' };
  }

  const cacheKey = `${rawArtist.toLowerCase()}|${rawTitle.toLowerCase()}`;
  if (lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  const getParams = new URLSearchParams({
    track_name: rawTitle,
    artist_name: rawArtist
  });
  if (album && String(album).trim()) {
    getParams.set('album_name', String(album).trim());
  }
  if (Number(durationSec) > 0) {
    getParams.set('duration', String(Math.round(Number(durationSec))));
  }

  const direct = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${getParams.toString()}`, 4500);
  if (direct.ok && direct.data) {
    const parsed = normalizeCandidate(direct.data);
    if (parsed) {
      cacheSet(cacheKey, parsed);
      return parsed;
    }
  }

  const cleanedTitle = cleanTrackTitle(rawTitle) || rawTitle;
  const cleanedArtist = cleanArtistName(rawArtist);
  const searchParams = new URLSearchParams({ track_name: cleanedTitle });
  if (cleanedArtist) searchParams.set('artist_name', cleanedArtist);

  const search = await fetchJsonWithTimeout(`https://lrclib.net/api/search?${searchParams.toString()}`, 4500);
  if (search.ok && Array.isArray(search.data) && search.data.length > 0) {
    const candidates = search.data.map((item) => ({ item, parsed: normalizeCandidate(item) })).filter((x) => x.parsed);
    const targetDur = Number(durationSec) || 0;

    candidates.sort((a, b) => {
      if (a.parsed.synced !== b.parsed.synced) return a.parsed.synced ? -1 : 1;
      if (targetDur > 0) {
        const diffA = Math.abs((Number(a.item.duration) || targetDur) - targetDur);
        const diffB = Math.abs((Number(b.item.duration) || targetDur) - targetDur);
        return diffA - diffB;
      }
      return 0;
    });

    if (candidates[0]?.parsed) {
      cacheSet(cacheKey, candidates[0].parsed);
      return candidates[0].parsed;
    }
  }

  const empty = { found: false, synced: false, lines: [], plain: '' };
  cacheSet(cacheKey, empty);
  return empty;
}
