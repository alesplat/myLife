import { backend, nextUpdatedAt } from './backend';
import {
  AI_CONFIG_UPDATED_EVENT,
  AI_PREFERENCES_SAVED_EVENT,
  DEFAULT_GEMINI_AUDIO_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_AUDIO_MODEL,
  DEFAULT_GROQ_MODEL,
  getDefaultAiPreferences,
  normalizeAiPreferences,
  normalizeThinkingLevel,
  readLegacyAiPreferences,
  readLocalAiKeys,
  saveLocalAiKeys,
  type AiPreferences,
  type AiProvider,
  type GeminiThinkingLevel,
} from './aiPreferences';

export { DEFAULT_GROQ_AUDIO_MODEL, type AiProvider, type GeminiThinkingLevel } from './aiPreferences';

export interface AiConfig extends AiPreferences {
  groqApiKey: string;
  geminiApiKey: string;
}

export function getDefaultAiConfig(): AiConfig {
  return { ...getDefaultAiPreferences(), groqApiKey: '', geminiApiKey: '' };
}

export function loadAiConfig(): AiConfig {
  return {
    ...normalizeAiPreferences(backend.getUiSettings().aiPreferences ?? readLegacyAiPreferences()),
    ...readLocalAiKeys(),
  };
}

export function saveAiConfig(cfg: AiConfig): AiConfig {
  const preferences = normalizeAiPreferences(cfg);
  const localKeys = { groqApiKey: cfg.groqApiKey.trim(), geminiApiKey: cfg.geminiApiKey.trim() };
  saveLocalAiKeys(localKeys);
  backend.patchUiSettings({
    aiPreferences: { ...preferences, updatedAt: nextUpdatedAt(backend.getUiSettings().aiPreferences?.updatedAt) },
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AI_CONFIG_UPDATED_EVENT));
    window.dispatchEvent(new Event(AI_PREFERENCES_SAVED_EVENT));
  }
  return { ...preferences, ...localKeys };
}

export interface AiModelOption {
  value: string;
  label: string;
  supportsThinking?: boolean;
}

export const GROQ_AUDIO_MODELS: AiModelOption[] = [
  {
    value: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo (Consigliato · Veloce)',
    supportsThinking: false,
  },
  {
    value: 'whisper-large-v3',
    label: 'Whisper Large v3 (Massima precisione)',
    supportsThinking: false,
  },
];

export const GEMINI_THINKING_LEVELS: Array<{
  value: GeminiThinkingLevel;
  label: string;
  desc: string;
}> = [
  { value: 'low', label: 'Basso', desc: 'Veloce e conciso (consigliato)' },
  { value: 'medium', label: 'Medio', desc: 'Bilanciato tra velocità e qualità' },
  { value: 'high', label: 'Alto', desc: 'Ragionamento approfondito' },
  { value: 'auto', label: 'Auto', desc: 'Default nativo del modello' },
];

export function getGeminiThinkingLabel(level: GeminiThinkingLevel): string {
  return GEMINI_THINKING_LEVELS.find((l) => l.value === level)?.label || 'Basso';
}

export function isGemmaModel(model: string): boolean {
  return model.trim().toLowerCase().startsWith('gemma-');
}

export function inferModelSupportsThinking(provider: AiProvider, model: string): boolean {
  const lower = (model || '').trim().toLowerCase();
  if (!lower) return false;
  if (provider === 'gemini') {
    if (
      lower.includes('tts') ||
      lower.includes('transcribe') ||
      lower.includes('embedding') ||
      lower.includes('audio') ||
      isGemmaModel(lower)
    ) {
      return false;
    }
    if (lower.includes('thinking')) return true;
    if (/gemini-2\.5/.test(lower) && !lower.includes('image')) return true;
    if (/gemini-[3-9]/.test(lower)) return true;
    if (
      lower === 'gemini-flash-latest' ||
      lower === 'gemini-flash-lite-latest' ||
      lower === 'gemini-pro-latest'
    ) {
      return true;
    }
    return false;
  }
  return (
    lower.includes('qwen3') ||
    lower.includes('deepseek-r1') ||
    lower.includes('gpt-oss') ||
    lower.includes('reasoning') ||
    lower.includes('thinking')
  );
}

export function doesModelSupportThinking(
  provider: AiProvider,
  model: string,
  knownModels?: AiModelOption[]
): boolean {
  const matched = knownModels?.find((m) => m.value === model);
  if (matched && typeof matched.supportsThinking === 'boolean') {
    return matched.supportsThinking;
  }
  return inferModelSupportsThinking(provider, model);
}

export function buildGeminiThinkingConfig(
  model: string,
  level: GeminiThinkingLevel
): Record<string, unknown> | undefined {
  if (level === 'auto' || !inferModelSupportsThinking('gemini', model)) return undefined;
  const lower = model.toLowerCase();
  if (lower.includes('gemini-2.5')) {
    const budget = level === 'low' ? 1024 : level === 'medium' ? 8192 : 24576;
    return { thinkingBudget: budget };
  }
  const apiLevel = level === 'low' ? 'LOW' : level === 'medium' ? 'MEDIUM' : 'HIGH';
  return { thinkingLevel: apiLevel };
}

export type AiActionId =
  | 'rewrite'
  | 'summarize_text'
  | 'summarize'
  | 'todos'
  | 'synonyms'
  | 'antonyms'
  | 'meaning'
  | 'translate'
  | 'custom';

export interface AiActionPreset {
  id: AiActionId;
  label: string;
  shortDesc: string;
  instruction: string;
}

export const TRANSLATE_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'Inglese', label: 'Inglese' },
  { code: 'Italiano', label: 'Italiano' },
  { code: 'Spagnolo', label: 'Spagnolo' },
  { code: 'Francese', label: 'Francese' },
  { code: 'Tedesco', label: 'Tedesco' },
  { code: 'Portoghese', label: 'Portoghese' },
];

export const AI_ACTIONS: AiActionPreset[] = [
  {
    id: 'rewrite',
    label: 'Riscrivi meglio',
    shortDesc: 'Più chiaro, ordinato e leggibile',
    instruction:
      'Riscrivi il testo in modo più chiaro, ordinato e professionale, mantenendo tutte le informazioni, i dettagli e il significato originale.',
  },
  {
    id: 'summarize_text',
    label: 'Riassumi testo',
    shortDesc: 'Sintesi discorsiva chiara e concisa',
    instruction:
      'Riassumi il testo in modo chiaro, conciso e ben strutturato in forma discorsiva (brevi paragrafi scorrevoli senza elenchi puntati), conservando tutti i concetti chiave e le informazioni essenziali.',
  },
  {
    id: 'summarize',
    label: 'Riassumi in punti',
    shortDesc: 'Sintesi chiara ad elenco puntato',
    instruction:
      'Riassumi il testo in modo sintetico e chiaro utilizzando un elenco puntato (- ) con i concetti chiave e le decisioni emerse.',
  },
  {
    id: 'todos',
    label: 'Estrai TODO',
    shortDesc: 'Crea una checklist operativa',
    instruction:
      'Estrai tutte le azioni, attività da fare, scadenze e follow-up dal testo sotto forma di checklist Markdown usando esattamente "- [ ] " all\'inizio di ogni riga.',
  },
];

export const WORD_AI_ACTIONS: AiActionPreset[] = [
  {
    id: 'synonyms',
    label: 'Sinonimi',
    shortDesc: 'Proponi parole con significato simile',
    instruction:
      'Proponi tra 6 e 10 sinonimi precisi e naturali della parola indicata, nella stessa lingua e nella stessa forma grammaticale (genere/numero/tempo verbale). Restituisci SOLO la lista delle parole separate da una virgola, senza spiegazioni, numeri o punti elenco.',
  },
  {
    id: 'antonyms',
    label: 'Contrari',
    shortDesc: 'Proponi parole con significato opposto',
    instruction:
      'Proponi tra 6 e 10 contrari (antonimi) precisi e naturali della parola indicata, nella stessa lingua e nella stessa forma grammaticale (genere/numero/tempo verbale). Restituisci SOLO la lista delle parole separate da una virgola, senza spiegazioni, numeri o punti elenco.',
  },
  {
    id: 'meaning',
    label: 'Significato',
    shortDesc: 'Spiegazione chiara e breve esempio',
    instruction:
      'Spiega in modo chiaro, preciso e conciso il significato della parola indicata (in italiano), aggiungendo una breve frase di esempio se utile. Restituisci solo la spiegazione senza premesse o saluti.',
  },
];

export const GROQ_MODELS: AiModelOption[] = [
  { value: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b', supportsThinking: true },
  { value: 'qwen/qwen3.8-27b', label: 'qwen/qwen3.8-27b', supportsThinking: true },
  { value: 'openai/gpt-oss-20b', label: 'openai/gpt-oss-20b', supportsThinking: true },
  { value: 'allam-2-7b', label: 'allam-2-7b', supportsThinking: false },
];

export const GEMINI_MODELS: AiModelOption[] = [
  { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Consigliato)', supportsThinking: true },
  { value: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash', supportsThinking: true },
  { value: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', supportsThinking: true },
  { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', supportsThinking: true },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', supportsThinking: true },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', supportsThinking: true },
  { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', supportsThinking: true },
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', supportsThinking: true },
  { value: 'gemma-4-31b-it', label: 'Gemma 4 31B', supportsThinking: false },
  { value: 'gemma-4-26b-a4b-it', label: 'Gemma 4 26B A4B', supportsThinking: false },
];

export const DEFAULT_AI_WORKER_URL = 'https://giorno-oauth-worker.alesplat98.workers.dev';
const LS_OAUTH_CFG_KEY = 'giorno_oauth_cfg_v1';

export interface WorkerAiStatus {
  groq: boolean;
  gemini: boolean;
  geminiPdfAttachments?: boolean;
}

const EMPTY_WORKER_AI_STATUS: WorkerAiStatus = {
  groq: false,
  gemini: false,
  geminiPdfAttachments: false,
};
let cachedWorkerAiStatus: { url: string; status: WorkerAiStatus; ts: number } | null = null;
let inFlightWorkerAiStatus: { url: string; promise: Promise<WorkerAiStatus> } | null = null;

/**
 * Restituisce true quando il provider/modello attivo supporta l'invio diretto di file PDF nativi
 * (inlineData application/pdf) senza dover ricostruire il testo lato client con pdf.js.
 */
export function canSendNativePdfAttachments(params: {
  config: AiConfig;
  provider: AiProvider;
  model: string;
  workerStatus: WorkerAiStatus;
}): boolean {
  if (params.provider !== 'gemini') return false;
  const modelLower = (params.model || '').trim().toLowerCase();
  if (modelLower.startsWith('gemma-')) return false;
  const hasPersonalGeminiKey = Boolean(params.config.geminiApiKey.trim());
  if (hasPersonalGeminiKey) return true;
  return Boolean(params.workerStatus.geminiPdfAttachments);
}

export function resolveAiWorkerUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LS_OAUTH_CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { oauthWorkerUrl?: string };
        const custom = (parsed.oauthWorkerUrl || '').trim().replace(/\/+$/, '');
        if (custom) return custom;
      }
    } catch {
      // ignore storage errors
    }
  }
  return DEFAULT_AI_WORKER_URL;
}

export function getCachedWorkerAiStatus(): WorkerAiStatus {
  return cachedWorkerAiStatus?.status || EMPTY_WORKER_AI_STATUS;
}

export async function fetchWorkerAiStatus(forceRefresh = false): Promise<WorkerAiStatus> {
  const workerUrl = resolveAiWorkerUrl();
  if (
    !forceRefresh &&
    cachedWorkerAiStatus &&
    cachedWorkerAiStatus.url === workerUrl &&
    Date.now() - cachedWorkerAiStatus.ts < 60_000
  ) {
    return cachedWorkerAiStatus.status;
  }
  if (!forceRefresh && inFlightWorkerAiStatus && inFlightWorkerAiStatus.url === workerUrl) {
    return inFlightWorkerAiStatus.promise;
  }

  const run = (async (): Promise<WorkerAiStatus> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), 8_000)
      : null;
    try {
      const res = await fetch(`${workerUrl}/ai/status`, {
        method: 'GET',
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) {
        return EMPTY_WORKER_AI_STATUS;
      }
      const data = (await res.json()) as {
        providers?: { groq?: boolean; gemini?: boolean };
        capabilities?: { geminiPdfAttachments?: boolean };
      };
      const status: WorkerAiStatus = {
        groq: Boolean(data?.providers?.groq),
        gemini: Boolean(data?.providers?.gemini),
        geminiPdfAttachments: Boolean(data?.capabilities?.geminiPdfAttachments),
      };
      cachedWorkerAiStatus = { url: workerUrl, status, ts: Date.now() };
      return status;
    } catch {
      return EMPTY_WORKER_AI_STATUS;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  })();

  inFlightWorkerAiStatus = { url: workerUrl, promise: run };
  run.finally(() => {
    if (inFlightWorkerAiStatus?.promise === run) {
      inFlightWorkerAiStatus = null;
    }
  });
  return run;
}

export async function resolveWorkerAiAuthHeaders(): Promise<Record<string, string>> {
  try {
    const token = await backend.getWorkerSession();
    if (token && token.trim()) {
      return { 'X-MyLife-Session': token.trim() };
    }
  } catch {
    // ignore session lookup errors
  }
  return {};
}

export async function listGeminiModels(apiKey: string): Promise<AiModelOption[]> {
  const key = apiKey.trim();
  const res = key
    ? await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
        headers: { 'x-goog-api-key': key },
      })
    : await fetch(`${resolveAiWorkerUrl()}/ai/models?provider=gemini`, {
        cache: 'no-store',
        credentials: 'include',
        headers: await resolveWorkerAiAuthHeaders(),
      });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as {
      error?: string | { message?: string };
    } | null;
    const msg =
      typeof errJson?.error === 'string' ? errJson.error : errJson?.error?.message;
    throw new Error(msg || `Errore caricamento modelli Gemini (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      thinking?: boolean | null;
      supportedGenerationMethods?: string[];
    }>;
  };
  const out: AiModelOption[] = [];
  const seen = new Set<string>();
  for (const m of data.models || []) {
    const methods = m.supportedGenerationMethods || [];
    if (!methods.includes('generateContent')) continue;
    const rawName = (m.name || '').replace(/^models\//, '').trim();
    if (!rawName || seen.has(rawName)) continue;
    const lower = rawName.toLowerCase();
    const isGemma = isGemmaModel(lower);
    if (!lower.includes('gemini') && !lower.startsWith('gemma-4-')) continue;
    if (
      lower.includes('embedding') ||
      lower.includes('tts') ||
      lower.includes('transcribe') ||
      lower.includes('image') ||
      lower.includes('audio') ||
      lower.includes('robotics') ||
      lower.includes('computer-use')
    ) {
      continue;
    }
    seen.add(rawName);
    const label = m.displayName ? `${m.displayName} (${rawName})` : rawName;
    const supportsThinking = !isGemma && (
      typeof m.thinking === 'boolean' ? m.thinking : inferModelSupportsThinking('gemini', rawName)
    );
    out.push({ value: rawName, label, supportsThinking });
  }
  out.sort((a, b) => b.value.localeCompare(a.value));
  return out;
}

function groqModelSortWeight(id: string): number {
  const lower = id.toLowerCase();
  if (lower.includes('gpt-oss-120b')) return 0;
  if (lower.includes('qwen')) return 1;
  if (lower.includes('gpt-oss-20b')) return 2;
  if (lower.includes('llama-3.3-70b') || lower.includes('llama-4')) return 3;
  if (lower.includes('llama')) return 4;
  if (lower.includes('allam')) return 99;
  return 50;
}

interface RawGroqModelItem {
  id?: string;
  active?: boolean;
  output_modalities?: string[];
  supported_features?: string[] | null;
}

async function fetchRawGroqModels(apiKey: string): Promise<RawGroqModelItem[]> {
  const key = apiKey.trim();
  const res = key
    ? await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      })
    : await fetch(`${resolveAiWorkerUrl()}/ai/models?provider=groq`, {
        cache: 'no-store',
        credentials: 'include',
        headers: await resolveWorkerAiAuthHeaders(),
      });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as {
      error?: string | { message?: string };
    } | null;
    const msg =
      typeof errJson?.error === 'string' ? errJson.error : errJson?.error?.message;
    throw new Error(msg || `Errore caricamento modelli Groq (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { data?: RawGroqModelItem[] };
  return data.data || [];
}

export async function listGroqModels(apiKey: string): Promise<AiModelOption[]> {
  const raw = await fetchRawGroqModels(apiKey);
  const out: AiModelOption[] = [];
  const seen = new Set<string>();
  for (const m of raw) {
    if (m.active === false) continue;
    const id = (m.id || '').trim();
    if (!id || seen.has(id)) continue;
    if (Array.isArray(m.output_modalities) && !m.output_modalities.includes('text')) {
      continue;
    }
    const lower = id.toLowerCase();
    if (
      lower.includes('whisper') ||
      lower.includes('tts') ||
      lower.includes('guard') ||
      lower.includes('safeguard') ||
      lower.includes('orpheus')
    ) {
      continue;
    }
    seen.add(id);
    const supportsThinking = Array.isArray(m.supported_features)
      ? m.supported_features.includes('reasoning')
      : inferModelSupportsThinking('groq', id);
    out.push({
      value: id,
      label: id,
      supportsThinking,
    });
  }
  out.sort((a, b) => {
    const wa = groqModelSortWeight(a.value);
    const wb = groqModelSortWeight(b.value);
    if (wa !== wb) return wa - wb;
    return a.value.localeCompare(b.value);
  });
  return out;
}

export async function listGroqAudioModels(apiKey: string): Promise<AiModelOption[]> {
  const raw = await fetchRawGroqModels(apiKey);
  const out: AiModelOption[] = [];
  const seen = new Set<string>();
  for (const m of raw) {
    if (m.active === false) continue;
    const id = (m.id || '').trim();
    if (!id || seen.has(id)) continue;
    const isTranscription =
      (Array.isArray(m.output_modalities) && m.output_modalities.includes('transcription')) ||
      id.toLowerCase().includes('whisper');
    if (!isTranscription) continue;
    seen.add(id);
    const known = GROQ_AUDIO_MODELS.find((k) => k.value === id);
    out.push({
      value: id,
      label: known ? known.label : id,
      supportsThinking: false,
    });
  }
  out.sort((a, b) => {
    if (a.value === DEFAULT_GROQ_AUDIO_MODEL) return -1;
    if (b.value === DEFAULT_GROQ_AUDIO_MODEL) return 1;
    return a.value.localeCompare(b.value);
  });
  return out;
}

export function getAvailableAiProvider(
  config: AiConfig,
  preferred: AiProvider,
  status: WorkerAiStatus
): AiProvider {
  const alternate = preferred === 'groq' ? 'gemini' : 'groq';
  return !isAiProviderReady(config, preferred, status) && isAiProviderReady(config, alternate, status)
    ? alternate
    : preferred;
}

export function isAiProviderReady(
  cfg: AiConfig,
  provider: AiProvider = cfg.provider,
  workerStatus?: WorkerAiStatus
): boolean {
  if (provider === 'groq') {
    return Boolean(cfg.groqApiKey.trim()) || Boolean(workerStatus?.groq);
  }
  return Boolean(cfg.geminiApiKey.trim()) || Boolean(workerStatus?.gemini);
}

export function getProviderDisplayName(provider: AiProvider): string {
  return provider === 'groq' ? 'Groq' : 'Gemini';
}

export function getActiveModelName(cfg: AiConfig, provider: AiProvider = cfg.provider): string {
  return provider === 'groq' ? cfg.groqModel : cfg.geminiModel;
}

export function getActiveAudioModelName(
  cfg: AiConfig,
  provider: AiProvider = cfg.audioProvider
): string {
  if (provider === 'groq') return cfg.groqAudioModel || DEFAULT_GROQ_AUDIO_MODEL;
  const model = cfg.geminiAudioModel || cfg.geminiModel;
  return model && !isGemmaModel(model) ? model : DEFAULT_GEMINI_AUDIO_MODEL;
}

export function htmlToPlainText(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const container = doc.body;
  container.querySelectorAll('script, style').forEach((el) => el.remove());
  container.querySelectorAll('li[data-type="taskItem"]').forEach((li) => {
    const checked = li.getAttribute('data-checked') === 'true';
    const prefix = checked ? '[x] ' : '[ ] ';
    li.prepend(doc.createTextNode(prefix));
  });
  container.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  container.querySelectorAll('p, div, li, h1, h2, h3, h4, tr').forEach((el) => {
    el.append('\n');
  });
  return (container.textContent || '')
    .replace(/\u200B/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInlineMarkdown(raw: string): string {
  const codeSpans: string[] = [];
  let s = escapeHtml(raw);
  s = s.replace(/`([^`]+)`/g, (_match, code: string) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\uE000CODE${idx}\uE001`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/\uE000CODE(\d+)\uE001/g, (_match, idxStr: string) => codeSpans[Number(idxStr)] ?? '');
  return s;
}

/**
 * Converts clean Markdown output from AI providers into rich TipTap-compatible HTML
 * (supporting paragraphs, headings, bullet/ordered lists, and TipTap TaskLists).
 */
export function markdownToNoteHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listMode: 'ul' | 'ol' | 'task' | null = null;

  const closeList = () => {
    if (!listMode) return;
    out.push(listMode === 'ol' ? '</ol>' : '</ul>');
    listMode = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    const taskMatch = line.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      if (listMode !== 'task') {
        closeList();
        out.push('<ul data-type="taskList">');
        listMode = 'task';
      }
      const checked = taskMatch[1].toLowerCase() === 'x';
      out.push(
        `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}"><p>${formatInlineMarkdown(taskMatch[2])}</p></li>`
      );
      continue;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listMode !== 'ul') {
        closeList();
        out.push('<ul>');
        listMode = 'ul';
      }
      out.push(`<li><p>${formatInlineMarkdown(ulMatch[1])}</p></li>`);
      continue;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listMode !== 'ol') {
        closeList();
        out.push('<ol>');
        listMode = 'ol';
      }
      out.push(`<li><p>${formatInlineMarkdown(olMatch[1])}</p></li>`);
      continue;
    }

    closeList();

    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = Math.min(3, hMatch[1].length);
      const px = level === 1 ? '18px' : level === 2 ? '16px' : '15px';
      out.push(
        `<p><span style="font-size: ${px}"><strong>${formatInlineMarkdown(hMatch[2])}</strong></span></p>`
      );
      continue;
    }

    out.push(`<p>${formatInlineMarkdown(line)}</p>`);
  }

  closeList();
  return out.join('') || '<p></p>';
}

export function parseWordSuggestions(raw: string, originalWord = ''): string[] {
  const cleaned = raw
    .replace(/\*\*|__|`/g, '')
    .replace(/^[^:\n]{0,40}:\s*/m, '')
    .trim();
  const parts = cleaned
    .split(/[\n,;•·]+/)
    .map((item) =>
      item
        .replace(/^\s*(?:[-*+]|\d+[.)])\s*/, '')
        .replace(/^["'«“”»]+|["'«“”».!?]+$/g, '')
        .trim()
    )
    .filter((item) => item.length > 0 && item.length <= 42);

  const seen = new Set<string>();
  const origLower = originalWord.trim().toLowerCase();
  const unique: string[] = [];
  for (const w of parts) {
    const lower = w.toLowerCase();
    if (lower === origLower || seen.has(lower)) continue;
    seen.add(lower);
    unique.push(w);
    if (unique.length >= 12) break;
  }
  return unique;
}

export function buildInstructionForAction(action: AiActionId, customPrompt?: string): string {
  if (action === 'custom') {
    const clean = (customPrompt || '').trim();
    return clean || 'Migliora questo testo rendendolo più chiaro e ben organizzato.';
  }
  if (action === 'translate') {
    const targetLang = (customPrompt || '').trim() || 'Inglese';
    return `Traduci in ${targetLang} in modo naturale, accurato e fedele all'originale, mantenendo eventuale formattazione Markdown (elenchi, checklist, grassetti, titoli). Se si tratta di una singola parola puoi eventualmente indicare 1-2 alternative principali separate da " / ". Restituisci SOLO la traduzione, senza virgolette, premesse o spiegazioni.`;
  }
  const preset =
    AI_ACTIONS.find((a) => a.id === action) || WORD_AI_ACTIONS.find((a) => a.id === action);
  return preset ? preset.instruction : AI_ACTIONS[0].instruction;
}

export function buildCopilotPrompt(
  action: AiActionId | null,
  sourceText: string,
  customPrompt?: string
): string {
  const instr = buildInstructionForAction(action || 'rewrite', customPrompt);
  return `${instr}\n\n---\n${sourceText.trim()}`;
}

export interface RunAiTransformParams {
  config: AiConfig;
  providerOverride?: AiProvider;
  modelOverride?: string;
  action: AiActionId;
  customPrompt?: string;
  sourceText: string;
  contextTitle?: string;
}

export interface AiInlineAttachment {
  mimeType: string;
  dataBase64: string;
}

export interface RunAiPromptParams {
  config: AiConfig;
  providerOverride?: AiProvider;
  modelOverride?: string;
  systemPrompt: string;
  userMessage: string;
  temperature?: number;
  /** Allegati binari opzionali (es. PDF scansionati su Gemini diretto). */
  attachments?: AiInlineAttachment[];
}

export async function runAiPrompt(params: RunAiPromptParams): Promise<string> {
  const { config, systemPrompt, userMessage, temperature = 0.35, attachments } = params;
  const provider = params.providerOverride || config.provider;
  const model = (params.modelOverride || getActiveModelName(config, provider)).trim();
  const hasAttachments = Boolean(attachments && attachments.length > 0);

  const personalKey =
    provider === 'groq' ? config.groqApiKey.trim() : config.geminiApiKey.trim();
  const resolvedModel =
    model || (provider === 'groq' ? DEFAULT_GROQ_MODEL : DEFAULT_GEMINI_MODEL);
  const supportsThinking = inferModelSupportsThinking(provider, resolvedModel);
  const thinkingLevel = supportsThinking
    ? normalizeThinkingLevel(
        provider === 'groq' ? config.groqThinkingLevel : config.geminiThinkingLevel
      )
    : 'auto';

  // Fallback to shared Cloudflare Worker proxy when no personal API key is configured
  if (!personalKey) {
    if (hasAttachments && provider !== 'gemini') {
      throw new Error(
        'Groq non supporta allegati PDF nativi. Passa a Gemini oppure usa l’estrazione testo.'
      );
    }
    const workerUrl = resolveAiWorkerUrl();
    const authHeaders = await resolveWorkerAiAuthHeaders();
    const res = await fetch(`${workerUrl}/ai/generate`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        provider,
        model: resolvedModel,
        thinkingLevel: supportsThinking ? thinkingLevel : 'auto',
        temperature,
        systemPrompt,
        userMessage,
        ...(hasAttachments ? { attachments } : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      text?: string;
      error?: string;
    } | null;
    if (!res.ok) {
      throw new Error(
        data?.error ||
          `Servizio AI condiviso non disponibile per ${getProviderDisplayName(provider)} (HTTP ${res.status}). Inserisci la tua API Key nelle Impostazioni → AI.`
      );
    }
    const text = (data?.text || '').trim();
    if (!text) {
      throw new Error(`${getProviderDisplayName(provider)} ha restituito una risposta vuota.`);
    }
    return text;
  }

  if (provider === 'groq') {
    if (hasAttachments) {
      throw new Error(
        'Groq non supporta allegati PDF scansionati senza testo selezionabile. Passa a Gemini con la tua API Key oppure carica il PDF digitale originale.'
      );
    }
    const groqEffort =
      supportsThinking && thinkingLevel !== 'auto' ? thinkingLevel : undefined;
    const sendGroq = (withEffort: boolean) =>
      fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${personalKey}`,
        },
        body: JSON.stringify({
          model: resolvedModel,
          temperature,
          ...(withEffort && groqEffort ? { reasoning_effort: groqEffort } : {}),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
        }),
      });

    let res = await sendGroq(true);
    if (res.status === 400 && groqEffort) {
      const probeErr = (await res.clone().json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      if (/reasoning/i.test(probeErr?.error?.message || '')) {
        res = await sendGroq(false);
      }
    }
    if (!res.ok) {
      const errJson = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(
        errJson?.error?.message || `Errore Groq API (HTTP ${res.status}). Verifica chiave e modello.`
      );
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = (data.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();
    if (!text) throw new Error('Groq ha restituito una risposta vuota.');
    return text;
  }

  const targetModelRaw = resolvedModel;
  const targetModel = encodeURIComponent(targetModelRaw);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;
  const thinkingConfig = buildGeminiThinkingConfig(targetModelRaw, thinkingLevel);

  const sendGeminiRequest = (withThinking: boolean, inlineSystem = false) => {
    const mergedUserMessage =
      inlineSystem && systemPrompt ? `${systemPrompt}\n\n${userMessage}` : userMessage;
    const attachmentParts = (attachments || []).map((att) => ({
      inlineData: {
        mimeType: att.mimeType,
        data: att.dataBase64,
      },
    }));
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': personalKey,
      },
      body: JSON.stringify({
        ...(!inlineSystem && systemPrompt
          ? {
              systemInstruction: {
                parts: [{ text: systemPrompt }],
              },
            }
          : {}),
        contents: [
          {
            role: 'user',
            parts: [...attachmentParts, { text: mergedUserMessage }],
          },
        ],
        generationConfig: {
          temperature,
          ...(withThinking && thinkingConfig ? { thinkingConfig } : {}),
        },
      }),
    });
  };

  let res = await sendGeminiRequest(true, false);
  if (res.status === 400) {
    const probeErr = (await res.clone().json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    const errMsg = probeErr?.error?.message || '';
    const unsupportedThinking = Boolean(thinkingConfig && /thinking/i.test(errMsg));
    const unsupportedSystem = Boolean(
      systemPrompt && /developer instruction|system.?instruction/i.test(errMsg)
    );
    if (unsupportedThinking || unsupportedSystem) {
      res = await sendGeminiRequest(!unsupportedThinking, unsupportedSystem);
    }
  }
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(
      errJson?.error?.message ||
        `Errore Gemini API (HTTP ${res.status}). Verifica API Key e modello.`
    );
  }
  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const text = (data.candidates?.[0]?.content?.parts || [])
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw new Error('Gemini ha restituito una risposta vuota.');
  return text;
}

export async function runAiTransform(params: RunAiTransformParams): Promise<string> {
  const { config, action, customPrompt, sourceText, contextTitle } = params;
  const cleanSource = sourceText.trim();

  if (!cleanSource && action !== 'custom') {
    throw new Error('Scrivi prima del testo nella nota o nel box data per poterlo elaborare.');
  }

  const instruction = buildInstructionForAction(action, customPrompt);
  const isWordLookup = action === 'synonyms' || action === 'antonyms';
  const isWordMeaning = action === 'meaning';
  const isTranslate = action === 'translate';
  const isSingleWordSource = !/\s/.test(cleanSource);
  const systemPrompt = isWordLookup
    ? "Sei un dizionario linguistico integrato nell'app di appunti myLife. " +
      'Rispondi nella stessa lingua della parola fornita (di default italiano). ' +
      'Restituisci SOLO una lista di 6-10 parole separate da virgola, senza alcuna premessa, spiegazione, numerazione o punteggiatura finale.'
    : isWordMeaning
      ? "Sei un dizionario integrato nell'app di appunti myLife. " +
        'Spiega in italiano in modo chiaro, preciso e conciso il significato della parola richiesta, includendo una breve frase di esempio se utile. ' +
        'Restituisci SOLO la spiegazione (puoi usare **grassetto** o *corsivo* in Markdown), senza saluti o premesse.'
      : isTranslate
        ? "Sei un traduttore preciso integrato nell'app di appunti myLife. " +
          'Restituisci SOLO la traduzione nella lingua richiesta (preservando eventuale formattazione Markdown come elenchi, checklist e grassetti), senza saluti, premesse, virgolette o spiegazioni.'
        : "Sei un assistente integrato nell'app di appunti myLife. " +
          'Rispondi nella stessa lingua del testo (di default italiano). ' +
          'Restituisci SOLO il testo finale pronto da inserire nella nota, senza saluti, premesse o spiegazioni (niente "Ecco il testo riscritto:"). ' +
          'Puoi usare Markdown pulito (**grassetto**, elenchi "- ", checklist "- [ ] " per TODO, titoli "## ").';

  const userMessage = [
    contextTitle ? `Contesto: ${contextTitle}` : '',
    `Richiesta: ${instruction}`,
    cleanSource
      ? isWordLookup || isWordMeaning || (isTranslate && isSingleWordSource)
        ? `\nParola: ${cleanSource}`
        : `\nTesto:\n${cleanSource}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return runAiPrompt({
    config,
    providerOverride: params.providerOverride,
    modelOverride: params.modelOverride,
    systemPrompt,
    userMessage,
    temperature: 0.35,
  });
}

export async function testAiConnection(config: AiConfig): Promise<string> {
  const result = await runAiTransform({
    config,
    action: 'custom',
    customPrompt: 'Rispondi solo con: OK',
    sourceText: 'Test connessione',
  });
  return result.slice(0, 60);
}
