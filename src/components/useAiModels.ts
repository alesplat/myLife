import { useEffect, useState } from 'react';
import {
  GEMINI_MODELS,
  GROQ_AUDIO_MODELS,
  GROQ_MODELS,
  isGemmaModel,
  listGeminiModels,
  listGroqAudioModels,
  listGroqModels,
  resolveAiWorkerUrl,
  type AiConfig,
  type AiModelOption,
  type WorkerAiStatus,
} from '../services/aiService';
import { getDefaultAiPreferences } from '../services/aiPreferences';

const catalogCache = new Map<string, { expiresAt: number; result: Promise<AiModelOption[]> }>();

function getCatalog(
  name: string,
  key: string,
  list: (key: string) => Promise<AiModelOption[]>
): Promise<AiModelOption[]> {
  const cacheKey = JSON.stringify([name, key || resolveAiWorkerUrl()]);
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.result;
  for (const [id, entry] of catalogCache) {
    if (Date.now() >= entry.expiresAt) catalogCache.delete(id);
  }
  const result = list(key).catch(() => {
    catalogCache.delete(cacheKey);
    return [];
  });
  catalogCache.set(cacheKey, { result, expiresAt: Date.now() + 60_000 });
  return result;
}

function useCatalog(
  name: string,
  key: string,
  active: boolean,
  list: (key: string) => Promise<AiModelOption[]>
) {
  const [result, setResult] = useState<{ key: string; options: AiModelOption[] } | null>(null);
  const identity = key || resolveAiWorkerUrl();

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void getCatalog(name, key, list).then((options) => {
      if (!cancelled) setResult({ key: identity, options });
    });
    return () => { cancelled = true; };
  }, [active, identity, key, list, name]);

  const options = active && result?.key === identity ? result.options : [];
  return { options, loading: active && result?.key !== identity };
}

const defaults = getDefaultAiPreferences();
const geminiAudioFallback = GEMINI_MODELS.filter((model) => !isGemmaModel(model.value));

function chooseModel(value: string, preferred: string, models: AiModelOption[]): string {
  if (models.some((model) => model.value === value)) return value;
  return models.find((model) => model.value === preferred)?.value ?? models[0]?.value ?? value;
}

export function useAiModels(config: AiConfig, worker: WorkerAiStatus, enabled: boolean) {
  const groqKey = config.groqApiKey.trim();
  const geminiKey = config.geminiApiKey.trim();
  const groqReady = enabled && Boolean(groqKey || worker.groq);
  const geminiReady = enabled && Boolean(geminiKey || worker.gemini);
  const groq = useCatalog('groq', groqKey, groqReady, listGroqModels);
  const groqAudio = useCatalog('groq-audio', groqKey, groqReady, listGroqAudioModels);
  const gemini = useCatalog('gemini', geminiKey, geminiReady, listGeminiModels);
  const groqModels = groq.options.length ? groq.options : GROQ_MODELS;
  const groqAudioModels = groqAudio.options.length ? groqAudio.options : GROQ_AUDIO_MODELS;
  const geminiModels = gemini.options.length ? gemini.options : GEMINI_MODELS;
  const geminiAudioOptions = gemini.options.filter((model) => !isGemmaModel(model.value));
  const geminiAudioModels = geminiAudioOptions.length ? geminiAudioOptions : geminiAudioFallback;

  const effective = {
    ...config,
    groqModel: chooseModel(config.groqModel, defaults.groqModel, groqModels),
    groqAudioModel: chooseModel(config.groqAudioModel, defaults.groqAudioModel, groqAudioModels),
    geminiModel: chooseModel(config.geminiModel, defaults.geminiModel, geminiModels),
    geminiAudioModel: chooseModel(config.geminiAudioModel, defaults.geminiAudioModel, geminiAudioModels),
  };
  return {
    effective,
    groqModels,
    groqAudioModels,
    geminiModels,
    geminiAudioModels,
    loadingGroqModels: groq.loading || groqAudio.loading,
    loadingGeminiModels: gemini.loading,
    // Preserve a saved selection if the live catalog could not be verified.
    verifiedConfig: {
      ...config,
      ...(groq.options.length ? { groqModel: effective.groqModel } : {}),
      ...(groqAudio.options.length ? { groqAudioModel: effective.groqAudioModel } : {}),
      ...(gemini.options.length ? { geminiModel: effective.geminiModel } : {}),
      ...(geminiAudioOptions.length ? { geminiAudioModel: effective.geminiAudioModel } : {}),
    },
  };
}
