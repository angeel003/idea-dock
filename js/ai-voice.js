import { DEFAULT_TIMEZONE } from './ics-parser.js';

function formatInTz(date, options, timeZone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('es-ES', { timeZone, ...options }).format(date);
}

function getEventStatusLabel(event, nowMs) {
  const startMs = event.start.getTime();
  const endMs = event.end.getTime();
  if (nowMs >= startMs && nowMs < endMs) return 'En curso';
  if (nowMs < startMs) return 'Próximo';
  return 'Finalizado';
}

/**
 * Construye un JSON compacto y estructurado de la agenda actual para enviarlo al LLM.
 */
export function buildCalendarContext(events = [], referenceDate = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const nowMs = referenceDate.getTime();

  const currentDateTime = formatInTz(
    referenceDate,
    {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    },
    timeZone
  );

  const items = events.map((ev) => ({
    day: formatInTz(ev.start, { weekday: 'short', day: '2-digit', month: '2-digit' }, timeZone),
    start: ev.isAllDay
      ? 'Todo el día'
      : formatInTz(ev.start, { hour: '2-digit', minute: '2-digit', hour12: false }, timeZone),
    end: ev.isAllDay
      ? 'Todo el día'
      : formatInTz(ev.end, { hour: '2-digit', minute: '2-digit', hour12: false }, timeZone),
    title: ev.title,
    source: ev.source === 'teams' ? 'Microsoft Teams' : 'Apple Calendar',
    status: getEventStatusLabel(ev, nowMs),
    location: ev.location || undefined
  }));

  return {
    timezone: timeZone,
    now: currentDateTime,
    totalEvents: items.length,
    events: items
  };
}

/**
 * Envía una consulta o petición de resumen al endpoint OpenAI/OpenRouter configurado.
 */
export async function askAssistant({ prompt, events = [], config = {}, mode = 'chat', history = [] }) {
  const apiKey = (config.LLM_API_KEY || '').trim();
  const baseUrl = (config.LLM_BASE_URL || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
  const model = (config.LLM_MODEL || 'google/gemini-2.5-flash').trim();

  if (!apiKey) {
    throw new Error('Configura tu LLM_API_KEY en Ajustes (⚙️) para usar el asistente de IA.');
  }
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    throw new Error('La URL base de IA (LLM_BASE_URL) no es válida.');
  }
  if (!model) {
    throw new Error('Especifica un modelo válido en Ajustes (LLM_MODEL).');
  }

  const calendarSnapshot = buildCalendarContext(events, new Date(), DEFAULT_TIMEZONE);

  const systemInstruction =
    mode === 'summary'
      ? [
          'Eres el asistente ejecutivo de Idea Dock. Responde SIEMPRE en español claro, directo y natural.',
          'Analiza el JSON de la agenda actual (zona horaria Europe/Madrid) y genera un resumen estructurado exactamente en estas 3 secciones breves:',
          '### Reuniones clave',
          '### Huecos libres',
          '### Prioridades del día',
          'Usa viñetas cortas con horarios concretos. Si no hay eventos, indícalo y sugiere aprovechar el tiempo libre.',
          `Agenda actual (JSON):\n${JSON.stringify(calendarSnapshot)}`
        ].join('\n\n')
      : [
          'Eres el asistente de voz personal de Idea Dock. Responde SIEMPRE en español conciso, natural y fácil de escuchar en voz alta (máximo 3-4 frases salvo que el usuario pida más detalle).',
          'Evita tablas o formato complejo. Basa tus respuestas en el JSON actual de la agenda en Europe/Madrid.',
          `Agenda actual (JSON):\n${JSON.stringify(calendarSnapshot)}`
        ].join('\n\n');

  const recentHistory = Array.isArray(history)
    ? history.slice(-6).map((msg) => ({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: String(msg.content || '')
      }))
    : [];

  const messages = [
    { role: 'system', content: systemInstruction },
    ...recentHistory,
    { role: 'user', content: prompt }
  ];

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };

  if (baseUrl.includes('openrouter.ai')) {
    headers['X-Title'] = 'Idea Dock';
    if (typeof window !== 'undefined' && window.location?.origin) {
      headers['HTTP-Referer'] = window.location.origin;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        temperature: mode === 'summary' ? 0.3 : 0.5
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      let detail = '';
      try {
        const errJson = await response.json();
        detail = errJson?.error?.message || '';
      } catch {
        // Sin detalle JSON
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Clave API rechazada (${response.status}). Revisa tu LLM_API_KEY en Ajustes.`);
      }
      if (response.status === 429) {
        throw new Error('Límite de peticiones alcanzado (429). Espera unos segundos e inténtalo de nuevo.');
      }
      throw new Error(`Error del proveedor de IA (${response.status})${detail ? `: ${detail}` : ''}`);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('El modelo devolvió una respuesta vacía.');
    }
    return content;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al consultar la IA.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^[-•*]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'enlace')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Controlador de Web Speech API (reconocimiento de voz + síntesis es-ES).
 */
export class VoiceController {
  constructor() {
    const SpeechRec =
      typeof window !== 'undefined'
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : null;
    this.SpeechRecognition = SpeechRec || null;
    this.synthesis = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    this.recognition = null;
    this.isListening = false;
    this.preferredVoice = null;

    if (this.synthesis) {
      this.#pickSpanishVoice();
      this.synthesis.addEventListener?.('voiceschanged', () => this.#pickSpanishVoice());
    }
  }

  get isRecognitionSupported() {
    return Boolean(this.SpeechRecognition);
  }

  get isSynthesisSupported() {
    return Boolean(this.synthesis);
  }

  #pickSpanishVoice() {
    if (!this.synthesis) return;
    const voices = this.synthesis.getVoices() || [];
    this.preferredVoice =
      voices.find((v) => v.lang.toLowerCase() === 'es-es' && v.localService) ||
      voices.find((v) => v.lang.toLowerCase() === 'es-es') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('es')) ||
      null;
  }

  startListening({ onInterim, onResult, onEnd, onError } = {}) {
    if (!this.SpeechRecognition) {
      onError?.('Tu navegador no soporta reconocimiento de voz. Usa el campo de texto.');
      return false;
    }

    this.stopSpeaking();

    if (this.isListening && this.recognition) {
      this.stopListening();
      return false;
    }

    const rec = new this.SpeechRecognition();
    rec.lang = 'es-ES';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalTranscript = '';

    rec.onstart = () => {
      this.isListening = true;
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalTranscript += transcript;
        } else {
          interim += transcript;
        }
      }
      if (interim) {
        onInterim?.(interim.trim());
      }
      if (finalTranscript.trim()) {
        onResult?.(finalTranscript.trim());
        finalTranscript = '';
      }
    };

    rec.onerror = (event) => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        onError?.('Permiso de micrófono denegado en el navegador.');
      } else if (code === 'no-speech') {
        onError?.('No se detectó voz. Inténtalo de nuevo.');
      } else if (code !== 'aborted') {
        onError?.(`Error de reconocimiento de voz (${code || 'desconocido'}).`);
      }
    };

    rec.onend = () => {
      this.isListening = false;
      this.recognition = null;
      onEnd?.();
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.isListening = false;
      this.recognition = null;
      onError?.('No se pudo iniciar el micrófono.');
      return false;
    }
  }

  stopListening() {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignorar si ya terminó
      }
      this.recognition = null;
    }
    this.isListening = false;
  }

  speak(text) {
    if (!this.synthesis) return;
    const cleaned = cleanTextForSpeech(text);
    if (!cleaned) return;

    this.synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = 'es-ES';
    utterance.rate = 1.03;
    if (this.preferredVoice) {
      utterance.voice = this.preferredVoice;
    }
    this.synthesis.speak(utterance);
  }

  stopSpeaking() {
    if (this.synthesis) {
      this.synthesis.cancel();
    }
  }
}
