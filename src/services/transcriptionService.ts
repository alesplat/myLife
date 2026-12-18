import {
  buildGeminiThinkingConfig,
  DEFAULT_GROQ_AUDIO_MODEL,
  getActiveAudioModelName,
  getProviderDisplayName,
  resolveAiWorkerUrl,
  resolveWorkerAiAuthHeaders,
  type AiConfig,
  type AiProvider,
} from './aiService';
import {
  blobToBase64,
  extractAudioChunks,
  joinTranscriptChunks,
  type ExtractedAudioChunk,
} from '../utils/audioExtractor';

export type TranscriptionLanguage = 'auto' | 'it' | 'en';

export const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo';

export interface TranscribeMediaParams {
  file: File;
  config: AiConfig;
  provider: AiProvider;
  language: TranscriptionLanguage;
  signal?: AbortSignal;
  onProgress?: (percent: number, stageLabel: string) => void;
}

export interface TranscribeMediaResult {
  markdown: string;
  rawTranscript: string;
  durationSec: number;
  chunksCount: number;
  providerUsed: AiProvider;
  modelUsed: string;
}

const MAX_AUTO_RETRY_WAIT_SEC = 300; // 5 minutes max automatic wait
const MAX_RETRIES_PER_STEP = 5;

class RateLimitError extends Error {
  retryAfterSec: number;

  constructor(message: string, retryAfterSec: number) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

function parseRetryAfterSeconds(message: string, retryAfterHeader?: string | null): number {
  const msg = message || '';

  // Check milliseconds BEFORE minutes+seconds so "850ms" is never matched as "850m" + "s"
  const msMatch = msg.match(/(?:try again|retry)\s+in\s+(\d+(?:\.\d+)?)\s*ms\b/i);
  if (msMatch) {
    return Math.max(1, Math.ceil(parseFloat(msMatch[1]) / 1000));
  }

  // e.g. "Please try again in 2m15.5s" or "try again in 1m 20s" or "try again in 2m"
  const minSecMatch = msg.match(
    /(?:try again|retry)\s+in\s+(\d+)\s*m(?:in(?:ute)?s?)?(?!s)(?:\s*(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?)?\b/i
  );
  if (minSecMatch) {
    const mins = parseInt(minSecMatch[1], 10) || 0;
    const secs = minSecMatch[2] ? parseFloat(minSecMatch[2]) : 0;
    return Math.max(1, Math.ceil(mins * 60 + secs));
  }

  // e.g. "Please try again in 20.5s" or "retry in 12.3 seconds"
  const secMatch = msg.match(/(?:try again|retry)\s+in\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)\b/i);
  if (secMatch) {
    return Math.max(1, Math.ceil(parseFloat(secMatch[1])));
  }

  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = parseFloat(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return Math.max(1, Math.ceil(numeric));
      }
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const deltaSec = Math.ceil((dateMs - Date.now()) / 1000);
        if (deltaSec > 0) return Math.max(1, deltaSec);
      }
    }
  }

  return 15;
}

function isRateLimitMessage(message: string): boolean {
  return /rate limit|too many requests|quota exceeded|resource_exhausted|HTTP 429|try again in/i.test(
    message
  );
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function waitWithCountdown(
  totalSeconds: number,
  providerLabel: string,
  progressPct: number,
  onProgress?: (percent: number, stageLabel: string) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Operazione annullata.', 'AbortError'));
      return;
    }

    const waitMs = Math.max(1, Math.ceil(totalSeconds)) * 1000;
    const deadlineMs = Date.now() + waitMs;
    const emit = (remainingSec: number) => {
      onProgress?.(
        progressPct,
        `Limite ${providerLabel} raggiunto, riprovo tra ${formatCountdown(remainingSec)}...`
      );
    };
    emit(Math.ceil(waitMs / 1000));

    const tick = () => {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        cleanup();
        resolve();
      } else {
        emit(Math.ceil(remainingMs / 1000));
      }
    };

    const intervalId = window.setInterval(tick, 1000);

    const onAbort = () => {
      cleanup();
      reject(new DOMException('Operazione annullata.', 'AbortError'));
    };

    const cleanup = () => {
      window.clearInterval(intervalId);
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withRateLimitRetry<T>(params: {
  providerLabel: string;
  progressPct: number;
  stageLabel: string;
  signal?: AbortSignal;
  onProgress?: (percent: number, stageLabel: string) => void;
  task: () => Promise<T>;
}): Promise<T> {
  const { providerLabel, progressPct, stageLabel, signal, onProgress, task } = params;

  for (let attempt = 0; attempt <= MAX_RETRIES_PER_STEP; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Operazione annullata.', 'AbortError');
    }
    try {
      return await task();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }

      let waitSec: number | null = null;
      if (err instanceof RateLimitError) {
        waitSec = err.retryAfterSec;
      } else if (err instanceof Error && isRateLimitMessage(err.message)) {
        waitSec = parseRetryAfterSeconds(err.message);
      }

      if (
        waitSec === null ||
        attempt >= MAX_RETRIES_PER_STEP ||
        waitSec > MAX_AUTO_RETRY_WAIT_SEC
      ) {
        throw err;
      }

      // Add +1s safety buffer so the provider's sliding bucket has fully refilled
      await waitWithCountdown(waitSec + 1, providerLabel, progressPct, onProgress, signal);
      onProgress?.(progressPct, stageLabel);
    }
  }

  throw new Error(`Limite di richieste ${providerLabel} superato.`);
}

function buildGeminiTranscriptionPrompt(
  language: TranscriptionLanguage,
  previousTail: string,
  chunkIndex: number,
  totalChunks: number
): string {
  const langRule =
    language === 'it'
      ? 'La lingua principale dell’audio è l’italiano.'
      : language === 'en'
        ? 'The primary language of the audio is English.'
        : 'Riconosci automaticamente la lingua parlata e trascrivi esattamente nella lingua originale.';

  const continuationHint =
    previousTail && chunkIndex > 0
      ? `\nQuesta è la parte ${chunkIndex + 1} di ${totalChunks} dello stesso audio. Ultime parole della parte precedente (solo per continuità, NON ripeterle): "${previousTail}"`
      : '';

  return [
    'Trascrivi in modo fedele, completo e pulito tutto il parlato presente in questo audio.',
    langRule,
    'Regole:',
    '- Aggiungi punteggiatura corretta e dividi in paragrafi leggibili.',
    '- Se riconosci chiaramente cambi di interlocutore, vai a capo.',
    '- Non inventare contenuti non presenti e non aggiungere introduzioni o commenti finali (restituisci SOLO la trascrizione).',
    '- Se l’audio contiene solo silenzio o rumore senza parlato comprensibile, restituisci una stringa vuota.',
    continuationHint,
  ]
    .filter(Boolean)
    .join('\n');
}

async function transcribeChunkWithGroq(
  chunk: ExtractedAudioChunk,
  apiKey: string,
  groqAudioModel: string,
  language: TranscriptionLanguage,
  previousTail: string,
  signal?: AbortSignal
): Promise<string> {
  const form = new FormData();
  form.append('file', chunk.blob, chunk.filename);
  form.append('model', groqAudioModel || DEFAULT_GROQ_AUDIO_MODEL);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (language !== 'auto') {
    form.append('language', language);
  }
  if (previousTail) {
    form.append('prompt', previousTail);
  }

  const trimmedKey = apiKey.trim();
  let res: Response;
  if (trimmedKey) {
    res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${trimmedKey}`,
      },
      body: form,
      signal,
    });
  } else {
    form.append('provider', 'groq');
    res = await fetch(`${resolveAiWorkerUrl()}/ai/transcribe`, {
      method: 'POST',
      credentials: 'include',
      headers: await resolveWorkerAiAuthHeaders(),
      body: form,
      signal,
    });
  }

  const data = (await res.json().catch(() => null)) as {
    text?: string;
    error?: string | { message?: string };
  } | null;

  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : data?.error?.message || `Errore trascrizione Groq (HTTP ${res.status})`;
    if (res.status === 429) {
      throw new RateLimitError(
        errMsg,
        parseRetryAfterSeconds(errMsg, res.headers.get('Retry-After'))
      );
    }
    if (res.status === 404 && !trimmedKey) {
      throw new Error(
        'Il Cloudflare Worker non ha ancora la rotta /ai/transcribe. Aggiorna worker.js su Cloudflare oppure inserisci la tua Groq API Key nelle Impostazioni AI.'
      );
    }
    throw new Error(errMsg);
  }

  return String(data?.text || '').trim();
}

async function transcribeChunkWithGemini(
  chunk: ExtractedAudioChunk,
  config: AiConfig,
  language: TranscriptionLanguage,
  previousTail: string,
  signal?: AbortSignal
): Promise<{ text: string; modelUsed: string }> {
  const targetModel = getActiveAudioModelName(config, 'gemini') || 'gemini-2.5-flash';
  const promptText = buildGeminiTranscriptionPrompt(
    language,
    previousTail,
    chunk.index,
    chunk.total
  );
  const trimmedKey = config.geminiApiKey.trim();

  if (trimmedKey) {
    const base64Audio = await blobToBase64(chunk.blob);
    const thinkingConfig = buildGeminiThinkingConfig(targetModel, 'low');

    const callGeminiDirect = (withThinking: boolean) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': trimmedKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: promptText },
                  {
                    inlineData: {
                      mimeType: chunk.mimeType || 'audio/wav',
                      data: base64Audio,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.15,
              ...(withThinking && thinkingConfig ? { thinkingConfig } : {}),
            },
          }),
          signal,
        }
      );

    let res = await callGeminiDirect(true);
    let data = (await res.json().catch(() => null)) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
      error?: { message?: string };
    } | null;

    if (res.status === 400 && thinkingConfig && /thinking/i.test(data?.error?.message || '')) {
      res = await callGeminiDirect(false);
      data = (await res.json().catch(() => null)) as typeof data;
    }

    if (!res.ok) {
      const errMsg =
        data?.error?.message || `Errore trascrizione Gemini (HTTP ${res.status})`;
      if (res.status === 429) {
        throw new RateLimitError(
          errMsg,
          parseRetryAfterSeconds(errMsg, res.headers.get('Retry-After'))
        );
      }
      throw new Error(errMsg);
    }

    const text = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || '')
      .join('')
      .trim();

    return { text, modelUsed: targetModel };
  }

  // Shared Worker proxy
  const form = new FormData();
  form.append('provider', 'gemini');
  form.append('file', chunk.blob, chunk.filename);
  form.append('model', targetModel);
  form.append('language', language);
  form.append('prompt', promptText);

  const res = await fetch(`${resolveAiWorkerUrl()}/ai/transcribe`, {
    method: 'POST',
    credentials: 'include',
    headers: await resolveWorkerAiAuthHeaders(),
    body: form,
    signal,
  });

  const data = (await res.json().catch(() => null)) as {
    text?: string;
    error?: string | { message?: string };
  } | null;

  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : data?.error?.message || `Errore trascrizione Gemini (HTTP ${res.status})`;
    if (res.status === 429) {
      throw new RateLimitError(
        errMsg,
        parseRetryAfterSeconds(errMsg, res.headers.get('Retry-After'))
      );
    }
    if (res.status === 404) {
      throw new Error(
        'Il Cloudflare Worker non ha ancora la rotta /ai/transcribe. Aggiorna worker.js su Cloudflare oppure inserisci la tua Gemini API Key nelle Impostazioni AI.'
      );
    }
    throw new Error(errMsg);
  }

  return { text: String(data?.text || '').trim(), modelUsed: targetModel };
}

export async function transcribeMediaFile(
  params: TranscribeMediaParams
): Promise<TranscribeMediaResult> {
  const { file, config, provider, language, signal, onProgress } = params;

  const extracted = await extractAudioChunks(file, {
    signal,
    onProgress: (pct, label) => onProgress?.(pct, label),
  });

  const { chunks, totalDurationSec } = extracted;
  const providerLabel = getProviderDisplayName(provider);
  const chunkTexts: string[] = [];
  const groqAudioModel = getActiveAudioModelName(config, 'groq');
  let modelUsed = getActiveAudioModelName(config, provider);

  const transcribeSpan = 62;

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      throw new DOMException('Operazione annullata.', 'AbortError');
    }

    const chunk = chunks[i];
    const basePct = 35 + Math.round((i / chunks.length) * transcribeSpan);
    const label =
      chunks.length > 1
        ? `Trascrizione blocco ${i + 1}/${chunks.length} con ${providerLabel}...`
        : `Trascrizione audio con ${providerLabel}...`;
    onProgress?.(basePct, label);

    const prevText = chunkTexts[chunkTexts.length - 1] || '';
    const previousTail = prevText.slice(-180).trim();

    if (provider === 'groq') {
      const text = await withRateLimitRetry({
        providerLabel,
        progressPct: basePct,
        stageLabel: label,
        signal,
        onProgress,
        task: () =>
          transcribeChunkWithGroq(
            chunk,
            config.groqApiKey,
            groqAudioModel,
            language,
            previousTail,
            signal
          ),
      });
      if (text) chunkTexts.push(text);
    } else {
      const out = await withRateLimitRetry({
        providerLabel,
        progressPct: basePct,
        stageLabel: label,
        signal,
        onProgress,
        task: () =>
          transcribeChunkWithGemini(
            chunk,
            config,
            language,
            previousTail,
            signal
          ),
      });
      modelUsed = out.modelUsed;
      if (out.text) chunkTexts.push(out.text);
    }
  }

  const rawTranscript = joinTranscriptChunks(chunkTexts).trim();
  if (!rawTranscript) {
    throw new Error(
      'Nessun parlato rilevato nella traccia audio. Verifica che il file contenga audio udibile.'
    );
  }

  onProgress?.(100, 'Trascrizione completata!');
  return {
    markdown: rawTranscript,
    rawTranscript,
    durationSec: totalDurationSec,
    chunksCount: chunks.length,
    providerUsed: provider,
    modelUsed,
  };
}
