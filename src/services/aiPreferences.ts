export type AiProvider = 'groq' | 'gemini';
export type GeminiThinkingLevel = 'low' | 'medium' | 'high' | 'auto';

export interface AiPreferences {
  provider: AiProvider;
  audioProvider: AiProvider;
  groqModel: string;
  groqAudioModel: string;
  groqThinkingLevel: GeminiThinkingLevel;
  geminiModel: string;
  geminiAudioModel: string;
  geminiThinkingLevel: GeminiThinkingLevel;
}

export interface SyncedAiPreferences extends AiPreferences {
  updatedAt: string;
}

export const AI_CONFIG_UPDATED_EVENT = 'giorno:ai-config-updated';
export const AI_PREFERENCES_SAVED_EVENT = 'giorno:ai-preferences-saved';
const LEGACY_AI_KEY = 'giorno_ai_config_v1';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const DEFAULT_GEMINI_AUDIO_MODEL = 'gemini-2.5-flash';
export const DEFAULT_GROQ_AUDIO_MODEL = 'whisper-large-v3-turbo';
export const DEFAULT_GEMINI_THINKING_LEVEL: GeminiThinkingLevel = 'low';

export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

export function normalizeThinkingLevel(raw: unknown): GeminiThinkingLevel {
  if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'auto') {
    return raw;
  }
  return DEFAULT_GEMINI_THINKING_LEVEL;
}

export function getDefaultAiPreferences(): AiPreferences {
  return {
    provider: 'gemini',
    audioProvider: 'groq',
    groqModel: DEFAULT_GROQ_MODEL,
    groqAudioModel: DEFAULT_GROQ_AUDIO_MODEL,
    groqThinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
    geminiModel: DEFAULT_GEMINI_MODEL,
    geminiAudioModel: DEFAULT_GEMINI_AUDIO_MODEL,
    geminiThinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
  };
}

export function normalizeAiPreferences(value: unknown): AiPreferences {
  const raw = value && typeof value === 'object' ? value as Partial<AiPreferences> : {};
  const defaults = getDefaultAiPreferences();
  const model = (candidate: unknown, fallback: string) =>
    typeof candidate === 'string' && candidate.trim() ? candidate.trim() : fallback;
  return {
    provider: raw.provider === 'groq' || raw.provider === 'gemini' ? raw.provider : defaults.provider,
    audioProvider: raw.audioProvider === 'groq' || raw.audioProvider === 'gemini'
      ? raw.audioProvider : defaults.audioProvider,
    groqModel: model(raw.groqModel, defaults.groqModel),
    groqAudioModel: model(raw.groqAudioModel, defaults.groqAudioModel),
    groqThinkingLevel: normalizeThinkingLevel(raw.groqThinkingLevel),
    geminiModel: model(raw.geminiModel, defaults.geminiModel),
    geminiAudioModel: model(raw.geminiAudioModel, defaults.geminiAudioModel),
    geminiThinkingLevel: normalizeThinkingLevel(raw.geminiThinkingLevel),
  };
}

export function normalizeSyncedAiPreferences(value: unknown): SyncedAiPreferences | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { updatedAt } = value as Partial<SyncedAiPreferences>;
  return {
    ...normalizeAiPreferences(value),
    updatedAt: typeof updatedAt === 'string' ? updatedAt : '',
  };
}

function readLocalAiConfig(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(LEGACY_AI_KEY) || 'null');
    return saved && typeof saved === 'object' ? saved as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const LEGACY_PREF_KEYS: ReadonlyArray<keyof AiPreferences> = [
  'provider',
  'audioProvider',
  'groqModel',
  'groqAudioModel',
  'groqThinkingLevel',
  'geminiModel',
  'geminiAudioModel',
  'geminiThinkingLevel',
];

export function readLegacyAiPreferences(): AiPreferences | undefined {
  const saved = readLocalAiConfig();
  return LEGACY_PREF_KEYS.some((key) => key in saved)
    ? normalizeAiPreferences(saved)
    : undefined;
}

export function readLocalAiKeys(): { groqApiKey: string; geminiApiKey: string } {
  const saved = readLocalAiConfig();
  return {
    groqApiKey: typeof saved.groqApiKey === 'string' ? saved.groqApiKey : '',
    geminiApiKey: typeof saved.geminiApiKey === 'string' ? saved.geminiApiKey : '',
  };
}

export function saveLocalAiKeys(keys: { groqApiKey: string; geminiApiKey: string }): void {
  try {
    localStorage.setItem(LEGACY_AI_KEY, JSON.stringify({
      groqApiKey: keys.groqApiKey.trim(),
      geminiApiKey: keys.geminiApiKey.trim(),
    }));
  } catch {
    // ignore storage quota or private-mode errors
  }
}
