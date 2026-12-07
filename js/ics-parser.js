export const DEFAULT_TIMEZONE = 'Europe/Madrid';

const WINDOWS_TO_IANA_TZ = {
  'Romance Standard Time': 'Europe/Madrid',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Helsinki',
  'GTB Standard Time': 'Europe/Athens',
  'Russian Standard Time': 'Europe/Moscow',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'SA Eastern Standard Time': 'America/Argentina/Buenos_Aires',
  'SA Pacific Standard Time': 'America/Bogota',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'China Standard Time': 'Asia/Shanghai',
  'India Standard Time': 'Asia/Kolkata',
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'Etc/UTC': 'UTC',
  'GMT': 'UTC'
};

const WEEKDAY_MAP = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6
};

const dtfCache = new Map();

function getFormatter(timeZone) {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

/**
 * Normaliza una URL ICS convirtiendo webcal:// o webcals:// a https://.
 */
export function normalizeIcsUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^webcals?:\/\//i, 'https://');
}

/**
 * Resuelve un identificador TZID (Windows o IANA) a una zona IANA válida.
 */
export function resolveTimeZone(tzid, fallbackTz = DEFAULT_TIMEZONE) {
  if (!tzid) return fallbackTz;
  const cleaned = tzid.replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return fallbackTz;
  if (WINDOWS_TO_IANA_TZ[cleaned]) {
    return WINDOWS_TO_IANA_TZ[cleaned];
  }
  try {
    getFormatter(cleaned);
    return cleaned;
  } catch {
    return fallbackTz;
  }
}

/**
 * Obtiene los componentes de fecha/hora locales en una zona IANA dada.
 */
export function getWallClockParts(date, timeZone = DEFAULT_TIMEZONE) {
  const parts = getFormatter(timeZone).formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second
  };
}

/**
 * Convierte fecha/hora local (wall-clock) de una zona IANA a un objeto Date UTC exacto.
 */
export function zonedWallTimeToDate(parts, timeZone = DEFAULT_TIMEZONE) {
  const { year, month, day, hour = 0, minute = 0, second = 0 } = parts;
  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);

  const calcOffsetMs = (utcGuessMs) => {
    const local = getWallClockParts(new Date(utcGuessMs), timeZone);
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second
    );
    return localAsUtc - utcGuessMs;
  };

  const offset1 = calcOffsetMs(targetUtcMs);
  let candidate = targetUtcMs - offset1;
  const offset2 = calcOffsetMs(candidate);
  if (offset2 !== offset1) {
    candidate = targetUtcMs - offset2;
  }
  return new Date(candidate);
}

/**
 * Calcula la ventana de 4 días (hoy 00:00 hasta hoy + 3 días 23:59:59.999) en Europe/Madrid.
 */
export function getCalendarWindow(referenceDate = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const today = getWallClockParts(referenceDate, timeZone);
  const windowStart = zonedWallTimeToDate(
    { year: today.year, month: today.month, day: today.day, hour: 0, minute: 0, second: 0 },
    timeZone
  );
  const endWall = new Date(Date.UTC(today.year, today.month - 1, today.day + 4));
  const windowEnd = zonedWallTimeToDate(
    {
      year: endWall.getUTCFullYear(),
      month: endWall.getUTCMonth() + 1,
      day: endWall.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0
    },
    timeZone
  );
  return { windowStart, windowEnd };
}

/**
 * Descarga el contenido .ics intentando conexión directa y, si falla por CORS/red,
 * reintentando a través de CORS_PROXY_URL.
 */
export async function fetchIcsText(url, corsProxyUrl = '', timeoutMs = 10000) {
  const normalizedUrl = normalizeIcsUrl(url);
  if (!normalizedUrl || !/^https?:\/\//i.test(normalizedUrl)) {
    throw new Error('La URL del calendario debe comenzar por http://, https:// o webcal://.');
  }

  const tryFetch = async (targetUrl) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const text = await response.text();
      if (!text || !text.includes('BEGIN:VCALENDAR')) {
        throw new Error('La respuesta no contiene un calendario iCalendar válido.');
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const text = await tryFetch(normalizedUrl);
    return { text, usedProxy: false };
  } catch (directError) {
    const proxy = typeof corsProxyUrl === 'string' ? corsProxyUrl.trim() : '';
    if (!proxy) {
      throw new Error(`Error al descargar directamente (${directError.message}) y sin proxy CORS configurado.`);
    }
    const proxiedUrl = `${proxy}${encodeURIComponent(normalizedUrl)}`;
    try {
      const text = await tryFetch(proxiedUrl);
      return { text, usedProxy: true };
    } catch (proxyError) {
      throw new Error(
        `No se pudo descargar el calendario ni directo (${directError.message}) ni vía proxy (${proxyError.message}).`
      );
    }
  }
}

function unfoldLines(rawText) {
  return rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
}

function unescapeIcsValue(value) {
  if (!value) return '';
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function parsePropertyLine(line) {
  const colonIdx = findUnquotedColon(line);
  if (colonIdx === -1) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments = splitUnquotedSemicolons(left);
  const name = segments[0].toUpperCase().trim();
  const params = {};

  for (let i = 1; i < segments.length; i += 1) {
    const eqIdx = segments[i].indexOf('=');
    if (eqIdx !== -1) {
      const pKey = segments[i].slice(0, eqIdx).toUpperCase().trim();
      const pVal = segments[i].slice(eqIdx + 1).replace(/^"|"$/g, '').trim();
      params[pKey] = pVal;
    }
  }
  return { name, params, value };
}

function findUnquotedColon(str) {
  let inQuotes = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) return i;
  }
  return -1;
}

function splitUnquotedSemicolons(str) {
  const parts = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === ';' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function parseIcsDateTime(rawValue, params = {}, defaultTz = DEFAULT_TIMEZONE) {
  const value = rawValue.trim();
  const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (dateOnlyMatch || params.VALUE === 'DATE') {
    const match = dateOnlyMatch || /^(\d{4})(\d{2})(\d{2})/.exec(value);
    if (!match) return null;
    const parts = {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
      hour: 0,
      minute: 0,
      second: 0
    };
    return {
      date: zonedWallTimeToDate(parts, defaultTz),
      isAllDay: true,
      timeZone: defaultTz,
      wallParts: parts
    };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(value);
  if (!dtMatch) return null;

  const parts = {
    year: Number(dtMatch[1]),
    month: Number(dtMatch[2]),
    day: Number(dtMatch[3]),
    hour: Number(dtMatch[4]),
    minute: Number(dtMatch[5]),
    second: Number(dtMatch[6])
  };
  const isUtc = Boolean(dtMatch[7]);

  if (isUtc) {
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
    return {
      date,
      isAllDay: false,
      timeZone: defaultTz,
      wallParts: getWallClockParts(date, defaultTz)
    };
  }

  const tz = resolveTimeZone(params.TZID, defaultTz);
  return {
    date: zonedWallTimeToDate(parts, tz),
    isAllDay: false,
    timeZone: tz,
    wallParts: parts
  };
}

function parseDurationMs(rawDuration) {
  if (!rawDuration) return 0;
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    rawDuration.trim()
  );
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] || 0);
  const days = Number(match[3] || 0);
  const hours = Number(match[4] || 0);
  const minutes = Number(match[5] || 0);
  const seconds = Number(match[6] || 0);
  return sign * (((weeks * 7 + days) * 86400 + hours * 3600 + minutes * 60 + seconds) * 1000);
}

function parseRRule(rawRule) {
  if (!rawRule) return null;
  const rule = {};
  for (const segment of rawRule.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx === -1) continue;
    const key = segment.slice(0, eqIdx).toUpperCase().trim();
    const val = segment.slice(eqIdx + 1).trim();
    rule[key] = val;
  }
  return rule.FREQ ? rule : null;
}

function extractMeetingUrl(urlProp, location, description) {
  const candidates = [];
  const regex = /https?:\/\/[^\s<>)"'\\]+/gi;

  for (const field of [urlProp, location, description]) {
    if (!field) continue;
    const matches = field.match(regex);
    if (matches) {
      for (const m of matches) {
        const cleaned = m.replace(/[.,;:!?]+$/, '');
        if (/^https?:\/\//i.test(cleaned)) {
          candidates.push(cleaned);
        }
      }
    }
  }

  if (candidates.length === 0) return '';
  const priorityPattern = /(teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|zoom\.us|webex\.com|facetime\.apple\.com)/i;
  return candidates.find((c) => priorityPattern.test(c)) || candidates[0];
}

function addDaysToWallParts(parts, deltaDays) {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second
  };
}

function daysInMonthUtc(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function expandRRuleOccurrences(rawEvent, windowStart, windowEnd, defaultTz) {
  const rule = parseRRule(rawEvent.rrule);
  if (!rule) return [];

  const freq = rule.FREQ.toUpperCase();
  const interval = Math.max(1, Number(rule.INTERVAL || 1));
  const countLimit = rule.COUNT ? Math.max(1, Number(rule.COUNT)) : Infinity;
  let untilDate = null;
  if (rule.UNTIL) {
    const parsedUntil = parseIcsDateTime(rule.UNTIL, {}, defaultTz);
    if (parsedUntil) {
      untilDate = parsedUntil.isAllDay
        ? new Date(parsedUntil.date.getTime() + 86400000 - 1)
        : parsedUntil.date;
    }
  }

  const effectiveEnd = untilDate && untilDate < windowEnd ? untilDate : windowEnd;
  const startInfo = rawEvent.startInfo;
  const durationMs = rawEvent.durationMs;
  const tz = startInfo.timeZone || defaultTz;
  const baseWall = startInfo.wallParts;
  const occurrences = [];
  const MAX_ITERATIONS = 5000;

  if (freq === 'DAILY') {
    let index = 0;
    if (!Number.isFinite(countLimit)) {
      const winWall = getWallClockParts(windowStart, tz);
      const baseDayMs = Date.UTC(baseWall.year, baseWall.month - 1, baseWall.day);
      const winDayMs = Date.UTC(winWall.year, winWall.month - 1, winWall.day);
      const diffDays = Math.floor((winDayMs - baseDayMs) / 86400000);
      if (diffDays > interval) {
        index = Math.floor(diffDays / interval) - 1;
      }
    }

    for (let iter = 0; iter < MAX_ITERATIONS && index < countLimit; iter += 1, index += 1) {
      const occWall = addDaysToWallParts(baseWall, index * interval);
      const occStart = zonedWallTimeToDate(occWall, tz);
      if (occStart >= effectiveEnd) break;
      const occEnd = new Date(occStart.getTime() + durationMs);
      if (occEnd > windowStart && occStart < windowEnd) {
        occurrences.push({ start: occStart, end: occEnd });
      }
    }
  } else if (freq === 'WEEKLY') {
    const byDays = rule.BYDAY
      ? rule.BYDAY.split(',')
          .map((token) => WEEKDAY_MAP[token.slice(-2).toUpperCase()])
          .filter((d) => d !== undefined)
      : [new Date(Date.UTC(baseWall.year, baseWall.month - 1, baseWall.day)).getUTCDay()];

    const uniqueSortedDays = [...new Set(byDays)].sort((a, b) => a - b);
    const startWeekday = new Date(Date.UTC(baseWall.year, baseWall.month - 1, baseWall.day)).getUTCDay();
    const weekStartWall = addDaysToWallParts(baseWall, -startWeekday);

    let weekIndex = 0;
    let producedCount = 0;

    if (!Number.isFinite(countLimit)) {
      const winWall = getWallClockParts(windowStart, tz);
      const baseWeekMs = Date.UTC(weekStartWall.year, weekStartWall.month - 1, weekStartWall.day);
      const winDayMs = Date.UTC(winWall.year, winWall.month - 1, winWall.day);
      const diffWeeks = Math.floor((winDayMs - baseWeekMs) / (7 * 86400000));
      if (diffWeeks > interval) {
        weekIndex = Math.floor(diffWeeks / interval) - 1;
      }
    }

    for (let iter = 0; iter < MAX_ITERATIONS && producedCount < countLimit; iter += 1, weekIndex += 1) {
      const curWeekWall = addDaysToWallParts(weekStartWall, weekIndex * interval * 7);
      let passedLimit = false;
      for (const wd of uniqueSortedDays) {
        const occWall = addDaysToWallParts(curWeekWall, wd);
        const occStart = zonedWallTimeToDate(occWall, tz);
        if (occStart < startInfo.date) continue;
        if (occStart >= effectiveEnd) {
          passedLimit = true;
          break;
        }
        producedCount += 1;
        if (producedCount > countLimit) {
          passedLimit = true;
          break;
        }
        const occEnd = new Date(occStart.getTime() + durationMs);
        if (occEnd > windowStart && occStart < windowEnd) {
          occurrences.push({ start: occStart, end: occEnd });
        }
      }
      if (passedLimit) break;
    }
  } else if (freq === 'MONTHLY') {
    let monthStep = 0;
    if (!Number.isFinite(countLimit)) {
      const winWall = getWallClockParts(windowStart, tz);
      const diffMonths = (winWall.year - baseWall.year) * 12 + (winWall.month - baseWall.month);
      if (diffMonths > interval) {
        monthStep = Math.floor(diffMonths / interval) - 1;
      }
    }

    for (let iter = 0; iter < MAX_ITERATIONS && monthStep < countLimit; iter += 1, monthStep += 1) {
      const totalMonths = baseWall.year * 12 + (baseWall.month - 1) + monthStep * interval;
      const year = Math.floor(totalMonths / 12);
      const month = (totalMonths % 12) + 1;
      const maxDay = daysInMonthUtc(year, month);
      if (baseWall.day > maxDay) continue;

      const occStart = zonedWallTimeToDate(
        { year, month, day: baseWall.day, hour: baseWall.hour, minute: baseWall.minute, second: baseWall.second },
        tz
      );
      if (occStart >= effectiveEnd) break;
      const occEnd = new Date(occStart.getTime() + durationMs);
      if (occEnd > windowStart && occStart < windowEnd) {
        occurrences.push({ start: occStart, end: occEnd });
      }
    }
  }

  return occurrences;
}

/**
 * Parsea un texto iCalendar (.ics) en eventos normalizados filtrados por ventana temporal
 * y ordenados cronológicamente.
 */
export function parseIcs(icsText, { source = 'apple', windowStart, windowEnd, timeZone = DEFAULT_TIMEZONE } = {}) {
  if (!icsText || typeof icsText !== 'string') return [];
  const win = windowStart && windowEnd ? { windowStart, windowEnd } : getCalendarWindow(new Date(), timeZone);
  const lines = unfoldLines(icsText).split('\n');

  const stack = [];
  let currentEvent = null;
  const rawEvents = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line) continue;

    const upper = line.toUpperCase();
    if (upper.startsWith('BEGIN:')) {
      const comp = upper.slice(6).trim();
      stack.push(comp);
      if (comp === 'VEVENT' && stack.length === 2) {
        currentEvent = {
          uid: '',
          summary: '',
          description: '',
          location: '',
          url: '',
          status: '',
          dtstart: null,
          dtend: null,
          duration: '',
          rrule: '',
          exdates: [],
          recurrenceId: null
        };
      }
      continue;
    }

    if (upper.startsWith('END:')) {
      const comp = upper.slice(4).trim();
      if (comp === 'VEVENT' && stack.length === 2 && currentEvent) {
        rawEvents.push(currentEvent);
        currentEvent = null;
      }
      stack.pop();
      continue;
    }

    // Ignorar propiedades dentro de bloques anidados como VALARM
    if (!currentEvent || stack[stack.length - 1] !== 'VEVENT') continue;

    const prop = parsePropertyLine(line);
    if (!prop) continue;

    switch (prop.name) {
      case 'UID':
        currentEvent.uid = prop.value.trim();
        break;
      case 'SUMMARY':
        currentEvent.summary = unescapeIcsValue(prop.value).trim();
        break;
      case 'DESCRIPTION':
        currentEvent.description = unescapeIcsValue(prop.value).trim();
        break;
      case 'LOCATION':
        currentEvent.location = unescapeIcsValue(prop.value).trim();
        break;
      case 'URL':
        currentEvent.url = prop.value.trim();
        break;
      case 'STATUS':
        currentEvent.status = prop.value.trim().toUpperCase();
        break;
      case 'DTSTART':
        currentEvent.dtstart = parseIcsDateTime(prop.value, prop.params, timeZone);
        break;
      case 'DTEND':
        currentEvent.dtend = parseIcsDateTime(prop.value, prop.params, timeZone);
        break;
      case 'DURATION':
        currentEvent.duration = prop.value.trim();
        break;
      case 'RRULE':
        currentEvent.rrule = prop.value.trim();
        break;
      case 'EXDATE': {
        for (const token of prop.value.split(',')) {
          const parsedEx = parseIcsDateTime(token, prop.params, timeZone);
          if (parsedEx) {
            currentEvent.exdates.push(parsedEx.date.getTime());
          }
        }
        break;
      }
      case 'RECURRENCE-ID': {
        const parsedRecId = parseIcsDateTime(prop.value, prop.params, timeZone);
        if (parsedRecId) {
          currentEvent.recurrenceId = parsedRecId.date.getTime();
        }
        break;
      }
      default:
        break;
    }
  }

  // Registrar excepciones por RECURRENCE-ID para no duplicar la instancia modificada
  const overriddenByUid = new Map();
  for (const ev of rawEvents) {
    if (ev.uid && ev.recurrenceId !== null) {
      if (!overriddenByUid.has(ev.uid)) {
        overriddenByUid.set(ev.uid, new Set());
      }
      overriddenByUid.get(ev.uid).add(ev.recurrenceId);
    }
  }

  const normalizedEvents = [];

  for (let i = 0; i < rawEvents.length; i += 1) {
    const ev = rawEvents[i];
    if (ev.status === 'CANCELLED' || !ev.dtstart) continue;

    const startInfo = ev.dtstart;
    let durationMs = 0;
    if (ev.dtend) {
      durationMs = Math.max(0, ev.dtend.date.getTime() - startInfo.date.getTime());
    } else if (ev.duration) {
      durationMs = Math.max(0, parseDurationMs(ev.duration));
    } else if (startInfo.isAllDay) {
      durationMs = 86400000;
    } else {
      durationMs = 3600000; // 1h por defecto si no hay DTEND ni DURATION
    }

    if (startInfo.isAllDay && durationMs === 0) {
      durationMs = 86400000;
    }

    const baseTitle = ev.summary || '(Sin título)';
    const meetingUrl = extractMeetingUrl(ev.url, ev.location, ev.description);
    const uid = ev.uid || `${source}-${i}-${startInfo.date.getTime()}`;

    const buildNormalized = (start, end, suffix = '') => ({
      id: `${source}:${uid}:${start.getTime()}${suffix}`,
      uid,
      source,
      title: baseTitle,
      start,
      end,
      isAllDay: startInfo.isAllDay,
      location: ev.location || '',
      meetingUrl,
      description: ev.description || ''
    });

    if (ev.rrule) {
      const exSet = new Set(ev.exdates);
      const overrideSet = overriddenByUid.get(ev.uid) || new Set();
      const occs = expandRRuleOccurrences(
        { startInfo, durationMs, rrule: ev.rrule },
        win.windowStart,
        win.windowEnd,
        timeZone
      );
      for (const occ of occs) {
        const ts = occ.start.getTime();
        if (exSet.has(ts) || overrideSet.has(ts)) continue;
        normalizedEvents.push(buildNormalized(occ.start, occ.end));
      }
    } else {
      const start = startInfo.date;
      const end = new Date(start.getTime() + durationMs);
      if (end > win.windowStart && start < win.windowEnd) {
        normalizedEvents.push(buildNormalized(start, end));
      }
    }
  }

  return sortEventsChronologically(normalizedEvents);
}

/**
 * Ordena eventos cronológicamente: inicio ascendente, todo el día primero, luego fin ascendente.
 */
export function sortEventsChronologically(events) {
  return [...events].sort((a, b) => {
    const startDiff = a.start.getTime() - b.start.getTime();
    if (startDiff !== 0) return startDiff;
    if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
    return a.end.getTime() - b.end.getTime();
  });
}

/**
 * Descarga y fusiona en paralelo los calendarios configurados de Apple y Microsoft Teams.
 */
export async function fetchAllCalendars({
  appleUrl = '',
  teamsUrl = '',
  corsProxyUrl = '',
  referenceDate = new Date(),
  timeZone = DEFAULT_TIMEZONE
}) {
  const { windowStart, windowEnd } = getCalendarWindow(referenceDate, timeZone);
  const sources = [];

  if (appleUrl && appleUrl.trim()) {
    sources.push({ key: 'apple', label: 'Apple Calendar', url: appleUrl });
  }
  if (teamsUrl && teamsUrl.trim()) {
    sources.push({ key: 'teams', label: 'Microsoft Teams', url: teamsUrl });
  }

  if (sources.length === 0) {
    return { events: [], errors: [], usedProxy: false };
  }

  const results = await Promise.allSettled(
    sources.map(async (src) => {
      const { text, usedProxy } = await fetchIcsText(src.url, corsProxyUrl);
      const events = parseIcs(text, {
        source: src.key,
        windowStart,
        windowEnd,
        timeZone
      });
      return { events, usedProxy };
    })
  );

  const merged = [];
  const errors = [];
  let usedProxy = false;

  results.forEach((res, idx) => {
    const src = sources[idx];
    if (res.status === 'fulfilled') {
      merged.push(...res.value.events);
      if (res.value.usedProxy) usedProxy = true;
    } else {
      errors.push(`${src.label}: ${res.reason?.message || 'Error desconocido'}`);
    }
  });

  return {
    events: sortEventsChronologically(merged),
    errors,
    usedProxy
  };
}

/**
 * Genera eventos ficticios realistas relativos a la hora actual para el Modo Demo.
 */
export function getDemoEvents(referenceDate = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const now = referenceDate;
  const nowMs = now.getTime();
  const todayParts = getWallClockParts(now, timeZone);

  const atDayOffset = (dayOffset, hour, minute = 0) => {
    const d = new Date(Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day + dayOffset));
    return zonedWallTimeToDate(
      {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour,
        minute,
        second: 0
      },
      timeZone
    );
  };

  const todayMidnight = atDayOffset(0, 0, 0);
  const tomorrowMidnight = atDayOffset(1, 0, 0);

  // Evento finalizado anteriormente hoy (si ya pasaron al menos 90 min desde medianoche)
  const finishedStart = new Date(Math.max(todayMidnight.getTime() + 15 * 60000, nowMs - 95 * 60000));
  const finishedEnd = new Date(finishedStart.getTime() + 45 * 60000);

  // Evento en curso ahora mismo
  const activeStart = new Date(Math.max(todayMidnight.getTime(), nowMs - 15 * 60000));
  const activeEnd = new Date(Math.min(tomorrowMidnight.getTime() - 60000, nowMs + 25 * 60000));

  // Próxima reunión en ~25 min (para activar cuenta atrás inmediata)
  const nextStart = new Date(nowMs + 28 * 60000);
  const nextEnd = new Date(nextStart.getTime() + 45 * 60000);

  // Otro bloque hoy más tarde (si cabe antes de fin del día) o en +3h
  const laterStart = new Date(Math.min(tomorrowMidnight.getTime() - 75 * 60000, nowMs + 130 * 60000));
  const laterEnd = new Date(laterStart.getTime() + 60 * 60000);

  const demo = [
    {
      id: 'demo-finished-1',
      uid: 'demo-finished-1',
      source: 'apple',
      title: 'Revisión matinal de prioridades y correo',
      start: finishedStart,
      end: finishedEnd,
      isAllDay: false,
      location: 'Escritorio',
      meetingUrl: '',
      description: 'Bloque de organización diaria.'
    },
    {
      id: 'demo-active-1',
      uid: 'demo-active-1',
      source: 'teams',
      title: 'Daily Sync · Arquitectura Frontend & PWA',
      start: activeStart,
      end: activeEnd,
      isAllDay: false,
      location: 'Microsoft Teams',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/demo-sync',
      description: 'Repaso de entregas y bloqueos.'
    },
    {
      id: 'demo-next-1',
      uid: 'demo-next-1',
      source: 'teams',
      title: '1:1 Producto · Hoja de ruta Q4',
      start: nextStart,
      end: nextEnd,
      isAllDay: false,
      location: 'Sala Virtual Teams',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/demo-roadmap',
      description: 'Definición de hitos y métricas.'
    },
    {
      id: 'demo-later-1',
      uid: 'demo-later-1',
      source: 'apple',
      title: 'Deep Work · Diseño de interfaz Bento',
      start: laterStart,
      end: laterEnd,
      isAllDay: false,
      location: 'Modo Concentración',
      meetingUrl: '',
      description: 'Sin interrupciones.'
    },
    {
      id: 'demo-day1-allday',
      uid: 'demo-day1-allday',
      source: 'apple',
      title: 'Entrega de sprint y pruebas de integración',
      start: atDayOffset(1, 0, 0),
      end: atDayOffset(2, 0, 0),
      isAllDay: true,
      location: 'Hito del equipo',
      meetingUrl: '',
      description: 'Todo el día.'
    },
    {
      id: 'demo-day1-teams',
      uid: 'demo-day1-teams',
      source: 'teams',
      title: 'Comité Técnico · Revisión de API y seguridad',
      start: atDayOffset(1, 10, 30),
      end: atDayOffset(1, 11, 30),
      isAllDay: false,
      location: 'Microsoft Teams',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/demo-comite',
      description: ''
    },
    {
      id: 'demo-day1-apple',
      uid: 'demo-day1-apple',
      source: 'apple',
      title: 'Entrenamiento y desconexión',
      start: atDayOffset(1, 18, 30),
      end: atDayOffset(1, 19, 30),
      isAllDay: false,
      location: 'Gimnasio Central',
      meetingUrl: '',
      description: ''
    },
    {
      id: 'demo-day2-teams',
      uid: 'demo-day2-teams',
      source: 'teams',
      title: 'Demo con cliente · Prototipo v2',
      start: atDayOffset(2, 12, 0),
      end: atDayOffset(2, 13, 0),
      isAllDay: false,
      location: 'Google Meet / Teams',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/demo-cliente',
      description: ''
    },
    {
      id: 'demo-day3-apple',
      uid: 'demo-day3-apple',
      source: 'apple',
      title: 'Planificación semanal y cierre de objetivos',
      start: atDayOffset(3, 9, 30),
      end: atDayOffset(3, 10, 30),
      isAllDay: false,
      location: 'Estudio',
      meetingUrl: '',
      description: ''
    }
  ];

  // Evitar solapamiento si ya es muy tarde en el día (>22:45)
  const validToday = demo.filter((ev) => ev.end > ev.start);
  return sortEventsChronologically(validToday);
}
