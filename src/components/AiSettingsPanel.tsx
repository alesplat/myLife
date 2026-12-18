import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  FileAudio,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAiModels } from './useAiModels';
import { AI_CONFIG_UPDATED_EVENT } from '../services/aiPreferences';
import { backend } from '../services/backend';
import {
  GEMINI_THINKING_LEVELS,
  doesModelSupportThinking,
  fetchWorkerAiStatus,
  getActiveAudioModelName,
  getActiveModelName,
  getCachedWorkerAiStatus,
  getProviderDisplayName,
  isAiProviderReady,
  loadAiConfig,
  saveAiConfig,
  testAiConnection,
  type AiConfig,
  type AiModelOption,
  type AiProvider,
  type WorkerAiStatus,
} from '../services/aiService';

interface SettingsModelSelectProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  header: string;
  ariaLabel: string;
  value: string;
  options: AiModelOption[];
  onSelect: (val: string) => void;
}

const SettingsModelSelect: React.FC<SettingsModelSelectProps> = ({
  open,
  onToggle,
  onClose,
  header,
  ariaLabel,
  value,
  options,
  onSelect,
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: 0, left: 0, width: 260, maxHeight: 220, ready: false });

  const list = useMemo(
    () =>
      options.some((m) => m.value === value)
        ? options
        : [{ value, label: value }, ...options],
    [options, value]
  );
  const activeOpt = list.find((m) => m.value === value) || list[0];

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const updatePosition = () => {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const modalCard = trigger.closest('.modal-card');
      const modalRect = modalCard ? modalCard.getBoundingClientRect() : null;

      const vpHeight = window.visualViewport?.height ?? window.innerHeight;
      const vpWidth = window.visualViewport?.width ?? window.innerWidth;
      const pad = 18;

      // Keep comfortable breathing room inside both the Settings modal card and the viewport
      const bottomLimit = Math.min(
        vpHeight - pad,
        modalRect ? modalRect.bottom - pad : vpHeight - pad
      );
      const topLimit = Math.max(pad, modalRect ? modalRect.top + pad : pad);

      const spaceBelow = Math.max(0, bottomLimit - rect.bottom - 6);
      const spaceAbove = Math.max(0, rect.top - topLimit - 6);

      const naturalHeight = menu
        ? Math.min(250, Math.max(menu.scrollHeight, menu.getBoundingClientRect().height || 0))
        : Math.min(250, 40 + list.length * 36);

      let top: number;
      let maxHeight: number;
      if (spaceBelow >= Math.min(naturalHeight, 200) && spaceBelow >= 170) {
        maxHeight = Math.max(120, Math.min(250, Math.floor(spaceBelow)));
        top = rect.bottom + 6;
      } else if (spaceAbove > spaceBelow) {
        maxHeight = Math.max(120, Math.min(250, Math.floor(spaceAbove)));
        const renderedHeight = Math.min(naturalHeight, maxHeight);
        top = Math.max(topLimit, rect.top - renderedHeight - 6);
      } else {
        maxHeight = Math.max(120, Math.min(250, Math.floor(spaceBelow)));
        top = rect.bottom + 6;
      }

      const width = Math.min(Math.round(rect.width), vpWidth - pad * 2);
      const left = Math.max(pad, Math.min(Math.round(rect.left), vpWidth - width - pad));

      setCoords({
        top: Math.round(top),
        left,
        width,
        maxHeight,
        ready: true,
      });
    };

    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, list.length]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
      <button
        ref={triggerRef}
        type="button"
        className={`m3-dropdown-trigger settings-m3-model-trigger ${open ? 'open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {activeOpt.label}
        </span>
        <ChevronDown size={14} className={`m3-dropdown-chevron ${open ? 'open' : ''}`} />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="m3-dropdown-menu settings-model-portal-menu"
            role="listbox"
            aria-label={ariaLabel}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              right: 'auto',
              bottom: 'auto',
              width: coords.width,
              maxHeight: coords.maxHeight,
              display: 'flex',
              flexDirection: 'column',
              zIndex: 5200,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
          >
            <div className="m3-dropdown-header" style={{ flexShrink: 0 }}>
              {header}
            </div>
            <div className="m3-dropdown-scroll" style={{ overflowY: 'auto', maxHeight: '100%' }}>
              {list.map((m) => {
                const isSelected = m.value === value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      onSelect(m.value);
                      onClose();
                    }}
                  >
                    <span className="m3-dropdown-item-main">{m.label}</span>
                    {isSelected && <Check size={12} />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export const AiSettingsPanel: React.FC = () => {
  const [aiSettingsMode, setAiSettingsMode] = useState<'text' | 'audio'>('text');
  const [openMenu, setOpenMenu] = useState<
    'groqModel' | 'geminiModel' | 'groqAudioModel' | 'geminiAudioModel' | null
  >(null);
  const [draftConfig, setAiConfig] = useState<AiConfig>(() => loadAiConfig());
  const [debouncedKeys, setDebouncedKeys] = useState(() => ({
    groqApiKey: draftConfig.groqApiKey,
    geminiApiKey: draftConfig.geminiApiKey,
  }));
  const [workerAiStatus, setWorkerAiStatus] = useState<WorkerAiStatus>(() =>
    getCachedWorkerAiStatus()
  );
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [aiSaved, setAiSaved] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mountedRef = useRef(true);
  const saveTimerRef = useRef<number | null>(null);
  const testRequestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (
      debouncedKeys.groqApiKey === draftConfig.groqApiKey &&
      debouncedKeys.geminiApiKey === draftConfig.geminiApiKey
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedKeys({
        groqApiKey: draftConfig.groqApiKey,
        geminiApiKey: draftConfig.geminiApiKey,
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    draftConfig.groqApiKey,
    draftConfig.geminiApiKey,
    debouncedKeys.groqApiKey,
    debouncedKeys.geminiApiKey,
  ]);

  const modelsQueryConfig = useMemo(
    () => ({
      ...draftConfig,
      groqApiKey: debouncedKeys.groqApiKey,
      geminiApiKey: debouncedKeys.geminiApiKey,
    }),
    [draftConfig, debouncedKeys]
  );

  const {
    effective: effectiveModelsConfig,
    verifiedConfig: verifiedModelsConfig,
    groqModels,
    groqAudioModels,
    geminiModels,
    geminiAudioModels,
    loadingGroqModels,
    loadingGeminiModels,
  } = useAiModels(modelsQueryConfig, workerAiStatus, true);

  const aiConfig = useMemo(
    () => ({
      ...effectiveModelsConfig,
      groqApiKey: draftConfig.groqApiKey,
      geminiApiKey: draftConfig.geminiApiKey,
    }),
    [effectiveModelsConfig, draftConfig.groqApiKey, draftConfig.geminiApiKey]
  );

  const verifiedConfig = useMemo(
    () => ({
      ...verifiedModelsConfig,
      groqApiKey: draftConfig.groqApiKey,
      geminiApiKey: draftConfig.geminiApiKey,
    }),
    [verifiedModelsConfig, draftConfig.groqApiKey, draftConfig.geminiApiKey]
  );

  const savedConfigRef = useRef(draftConfig);

  useEffect(() => {
    const onAiConfigUpdated = () => {
      const previous = savedConfigRef.current;
      const fresh = loadAiConfig();
      savedConfigRef.current = fresh;
      setAiConfig((draft) => Object.fromEntries(
        Object.entries(fresh).map(([field, value]) => {
          const key = field as keyof AiConfig;
          return [field, draft[key] === previous[key] ? value : draft[key]];
        })
      ) as unknown as AiConfig);
    };
    window.addEventListener(AI_CONFIG_UPDATED_EVENT, onAiConfigUpdated);
    return () => window.removeEventListener(AI_CONFIG_UPDATED_EVENT, onAiConfigUpdated);
  }, []);

  // Refresh Cloudflare Worker shared AI status on mount
  useEffect(() => {
    let cancelled = false;
    void fetchWorkerAiStatus(true).then((status) => {
      if (!cancelled) setWorkerAiStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistAiConfig = () => {
    const clean = saveAiConfig(verifiedConfig);
    savedConfigRef.current = clean;
    setAiConfig(clean);
    setDebouncedKeys({
      groqApiKey: clean.groqApiKey,
      geminiApiKey: clean.geminiApiKey,
    });
    setAiSaved(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (mountedRef.current) setAiSaved(false);
    }, 1800);
    return clean;
  };

  const handleTestAi = async () => {
    const clean = persistAiConfig();
    const targetProvider = aiSettingsMode === 'audio' ? clean.audioProvider : clean.provider;
    const reqId = ++testRequestIdRef.current;
    setAiTesting(true);
    setAiTestMsg(null);
    try {
      const reply = await testAiConnection({ ...clean, provider: targetProvider });
      if (!mountedRef.current || reqId !== testRequestIdRef.current) return;
      setAiTestMsg({ ok: true, text: `Connessione riuscita! Risposta: "${reply}"` });
    } catch (err) {
      if (!mountedRef.current || reqId !== testRequestIdRef.current) return;
      setAiTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (mountedRef.current && reqId === testRequestIdRef.current) {
        setAiTesting(false);
      }
    }
  };

  const textReady = isAiProviderReady(aiConfig, aiConfig.provider, workerAiStatus);
  const audioReady = isAiProviderReady(aiConfig, aiConfig.audioProvider, workerAiStatus);
  const needsAnyKey = !textReady || !audioReady;
  const hasSharedWorker = workerAiStatus.groq || workerAiStatus.gemini;

  const [keysOpen, setKeysOpen] = useState<boolean>(() => needsAnyKey);
  const prevNeedsAnyKeyRef = useRef<boolean>(needsAnyKey);
  useEffect(() => {
    if (needsAnyKey && !prevNeedsAnyKeyRef.current) {
      setKeysOpen(true);
    }
    prevNeedsAnyKeyRef.current = needsAnyKey;
  }, [needsAnyKey]);

  const activeTextModelList =
    aiConfig.provider === 'groq'
      ? groqModels
      : geminiModels;

  const activeTextModelValue =
    aiConfig.provider === 'groq' ? aiConfig.groqModel : aiConfig.geminiModel;

  const activeTextThinkingLevel =
    aiConfig.provider === 'groq' ? aiConfig.groqThinkingLevel : aiConfig.geminiThinkingLevel;

  const textSupportsThinking = doesModelSupportThinking(
    aiConfig.provider,
    activeTextModelValue,
    activeTextModelList
  );

  const activeThinkingLvlObj =
    GEMINI_THINKING_LEVELS.find((l) => l.value === activeTextThinkingLevel) ||
    GEMINI_THINKING_LEVELS[0];

  const isLoadingActiveModel =
    aiSettingsMode === 'text'
      ? aiConfig.provider === 'groq'
        ? loadingGroqModels
        : loadingGeminiModels
      : aiConfig.audioProvider === 'groq'
        ? loadingGroqModels
        : loadingGeminiModels;

  return (
    <>
      {/* 1. Unmistakable Hero Mode Selector Cards */}
      <div className="ai-mode-cards" role="tablist" aria-label="Scegli area AI da configurare">
        <button
          type="button"
          role="tab"
          aria-selected={aiSettingsMode === 'text'}
          className={`ai-mode-card mode-text ${aiSettingsMode === 'text' ? 'active' : ''}`}
          onClick={() => {
            setOpenMenu(null);
            setAiSettingsMode('text');
          }}
        >
          <div className="ai-mode-card-top">
            <span className="ai-mode-card-icon">
              <Sparkles size={16} />
            </span>
            {aiSettingsMode === 'text' && (
              <span className="ai-mode-card-check">
                <Check size={10} strokeWidth={3} />
                Selezionata
              </span>
            )}
          </div>
          <div>
            <div className="ai-mode-card-title">Testi &amp; Note</div>
            <div className="ai-mode-card-desc">
              Riscrivi, riassumi, TODO, sinonimi, significato e traduzioni
            </div>
          </div>
          <div className="ai-mode-card-summary" title={getActiveModelName(aiConfig, aiConfig.provider)}>
            <span className={`ai-status-dot ${textReady ? 'ready' : ''}`} />
            <span className="ai-mode-card-summary-text">
              <strong>{getProviderDisplayName(aiConfig.provider)}</strong> ·{' '}
              {getActiveModelName(aiConfig, aiConfig.provider)}
            </span>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={aiSettingsMode === 'audio'}
          className={`ai-mode-card mode-audio ${aiSettingsMode === 'audio' ? 'active' : ''}`}
          onClick={() => {
            setOpenMenu(null);
            setAiSettingsMode('audio');
          }}
        >
          <div className="ai-mode-card-top">
            <span className="ai-mode-card-icon">
              <FileAudio size={16} />
            </span>
            {aiSettingsMode === 'audio' && (
              <span className="ai-mode-card-check">
                <Check size={10} strokeWidth={3} />
                Selezionata
              </span>
            )}
          </div>
          <div>
            <div className="ai-mode-card-title">Audio &amp; Video</div>
            <div className="ai-mode-card-desc">
              Trascrizione da file video, tracce audio e microfono
            </div>
          </div>
          <div
            className="ai-mode-card-summary"
            title={getActiveAudioModelName(aiConfig, aiConfig.audioProvider)}
          >
            <span className={`ai-status-dot ${audioReady ? 'ready' : ''}`} />
            <span className="ai-mode-card-summary-text">
              <strong>{getProviderDisplayName(aiConfig.audioProvider)}</strong> ·{' '}
              {getActiveAudioModelName(aiConfig, aiConfig.audioProvider)}
            </span>
          </div>
        </button>
      </div>

      {/* 2. Dedicated Active Mode Workspace Panel with unmistakable banner */}
      <div
        className={`ai-mode-workspace ${aiSettingsMode === 'audio' ? 'mode-audio' : 'mode-text'}`}
        role="tabpanel"
        aria-label={
          aiSettingsMode === 'text'
            ? 'Configurazione AI per Testi e Note'
            : 'Configurazione AI per Audio e Video'
        }
      >
        <div className="ai-mode-workspace-head">
          <div className="ai-mode-workspace-head-left">
            <span className="ai-mode-workspace-head-icon">
              {aiSettingsMode === 'text' ? <Sparkles size={14} /> : <FileAudio size={14} />}
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="ai-mode-workspace-title">
                {aiSettingsMode === 'text'
                  ? 'Impostazioni AI · Testi & Note'
                  : 'Impostazioni AI · Audio & Video'}
              </div>
              <div className="ai-mode-workspace-sub">
                {aiSettingsMode === 'text'
                  ? 'Usate dal pulsante ✨ AI nelle note e sulla selezione testo'
                  : 'Usate per la trascrizione da video, file audio e microfono'}
              </div>
            </div>
          </div>
          <span className="ai-mode-workspace-badge">
            {aiSettingsMode === 'text' ? 'Testi' : 'Audio / Video'}
          </span>
        </div>

        <div className="ai-mode-workspace-body">
          {/* Provider Switcher */}
          <div className="field-group" style={{ margin: 0 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <label className="field-label" style={{ margin: 0 }}>
                {aiSettingsMode === 'text'
                  ? 'Motore predefinito per Testi'
                  : 'Motore predefinito per Audio & Video'}
              </label>
              <div
                className="settings-segmented"
                role="radiogroup"
                aria-label={
                  aiSettingsMode === 'text' ? 'Provider AI Testi' : 'Provider AI Audio e Video'
                }
              >
                {(
                  [
                    {
                      id: 'groq' as AiProvider,
                      label: aiSettingsMode === 'audio' ? 'Groq · Whisper' : 'Groq',
                      ready: isAiProviderReady(aiConfig, 'groq', workerAiStatus),
                    },
                    {
                      id: 'gemini' as AiProvider,
                      label: aiSettingsMode === 'audio' ? 'Gemini · Audio' : 'Gemini',
                      ready: isAiProviderReady(aiConfig, 'gemini', workerAiStatus),
                    },
                  ]
                ).map((p) => {
                  const isSelected =
                    aiSettingsMode === 'text'
                      ? aiConfig.provider === p.id
                      : aiConfig.audioProvider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      className={`settings-seg-btn ${isSelected ? 'active' : ''}`}
                      onClick={() => {
                        setOpenMenu(null);
                        setAiTestMsg(null);
                        setAiConfig((prev) =>
                          aiSettingsMode === 'text'
                            ? { ...prev, provider: p.id }
                            : { ...prev, audioProvider: p.id }
                        );
                      }}
                    >
                      <span className={`ai-status-dot ${p.ready ? 'ready' : ''}`} />
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Model Dropdown (Portal with smart upward flip) */}
          <div className="field-group" style={{ margin: 0 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <label className="field-label" style={{ margin: 0 }}>
                {aiSettingsMode === 'text'
                  ? `Modello ${getProviderDisplayName(aiConfig.provider)} (Testi)`
                  : `Modello ${getProviderDisplayName(aiConfig.audioProvider)} (Trascrizione)`}
              </label>
              {isLoadingActiveModel && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11,
                    color: 'var(--text-muted)',
                  }}
                >
                  <RefreshCw size={11} className="spin" />
                  Aggiornamento modelli...
                </span>
              )}
            </div>

            {aiSettingsMode === 'text' ? (
              aiConfig.provider === 'groq' ? (
                <SettingsModelSelect
                  open={openMenu === 'groqModel'}
                  onToggle={() => setOpenMenu((m) => (m === 'groqModel' ? null : 'groqModel'))}
                  onClose={() => setOpenMenu(null)}
                  header="Modelli Groq (Testi)"
                  ariaLabel="Modello Groq per Testi"
                  value={aiConfig.groqModel}
                  options={groqModels}
                  onSelect={(val) => setAiConfig((prev) => ({ ...prev, groqModel: val }))}
                />
              ) : (
                <SettingsModelSelect
                  open={openMenu === 'geminiModel'}
                  onToggle={() =>
                    setOpenMenu((m) => (m === 'geminiModel' ? null : 'geminiModel'))
                  }
                  onClose={() => setOpenMenu(null)}
                  header="Modelli Gemini (Testi)"
                  ariaLabel="Modello Gemini per Testi"
                  value={aiConfig.geminiModel}
                  options={geminiModels}
                  onSelect={(val) => setAiConfig((prev) => ({ ...prev, geminiModel: val }))}
                />
              )
            ) : aiConfig.audioProvider === 'groq' ? (
              <SettingsModelSelect
                open={openMenu === 'groqAudioModel'}
                onToggle={() =>
                  setOpenMenu((m) => (m === 'groqAudioModel' ? null : 'groqAudioModel'))
                }
                onClose={() => setOpenMenu(null)}
                header="Modelli Groq Audio (Whisper)"
                ariaLabel="Modello Groq per Trascrizione"
                value={aiConfig.groqAudioModel}
                options={groqAudioModels}
                onSelect={(val) => setAiConfig((prev) => ({ ...prev, groqAudioModel: val }))}
              />
            ) : (
              <SettingsModelSelect
                open={openMenu === 'geminiAudioModel'}
                onToggle={() =>
                  setOpenMenu((m) => (m === 'geminiAudioModel' ? null : 'geminiAudioModel'))
                }
                onClose={() => setOpenMenu(null)}
                header="Modelli Gemini (Audio & Video)"
                ariaLabel="Modello Gemini per Audio e Video"
                value={aiConfig.geminiAudioModel}
                options={geminiAudioModels}
                onSelect={(val) => setAiConfig((prev) => ({ ...prev, geminiAudioModel: val }))}
              />
            )}
          </div>

          {/* Reasoning Level (only in Text mode) */}
          {aiSettingsMode === 'text' && (
            <div
              className={`field-group ${!textSupportsThinking ? 'ai-thinking-disabled' : ''}`}
              style={{ margin: 0 }}
              aria-disabled={!textSupportsThinking}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <label className="field-label" style={{ margin: 0 }}>
                  Livello di ragionamento
                </label>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {textSupportsThinking
                    ? activeThinkingLvlObj.desc
                    : 'Non supportato da questo modello'}
                </span>
              </div>
              <div
                className="settings-segmented"
                role="radiogroup"
                aria-label="Livello di ragionamento"
              >
                {GEMINI_THINKING_LEVELS.map((lvl) => {
                  const isChecked =
                    textSupportsThinking && activeTextThinkingLevel === lvl.value;
                  return (
                    <button
                      key={lvl.value}
                      type="button"
                      role="radio"
                      disabled={!textSupportsThinking}
                      aria-checked={isChecked}
                      className={`settings-seg-btn ${isChecked ? 'active' : ''}`}
                      title={
                        textSupportsThinking
                          ? lvl.desc
                          : 'Non supportato dal modello selezionato'
                      }
                      onClick={() => {
                        if (!textSupportsThinking) return;
                        setAiConfig((prev) =>
                          prev.provider === 'groq'
                            ? { ...prev, groqThinkingLevel: lvl.value }
                            : { ...prev, geminiThinkingLevel: lvl.value }
                        );
                      }}
                    >
                      {lvl.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Unified Personal API Keys (shared across Testi & Audio/Video, never duplicated) */}
      <details
        className="settings-disclosure"
        open={keysOpen}
        onToggle={(e) => setKeysOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>Chiavi API personali (Groq &amp; Gemini)</span>
            <span className="ai-keys-status-pill">
              <span className={`ai-status-dot ${hasSharedWorker || !needsAnyKey ? 'ready' : ''}`} />
              {hasSharedWorker
                ? 'Accesso condiviso attivo'
                : needsAnyKey
                  ? 'Configurazione richiesta'
                  : 'Chiavi personali attive'}
            </span>
          </span>
          <ChevronDown size={15} className="settings-disclosure-chevron" />
        </summary>
        <div className="settings-disclosure-body">
          {hasSharedWorker && (
            <div className="ai-shared-banner" style={{ marginBottom: 4 }}>
              <span className="ai-status-dot ready" style={{ marginTop: 4, flexShrink: 0 }} />
              <span>
                <strong>Accesso condiviso Cloudflare attivo</strong> per{' '}
                {[workerAiStatus.groq ? 'Groq' : '', workerAiStatus.gemini ? 'Gemini' : '']
                  .filter(Boolean)
                  .join(' e ')}
                . Le chiavi qui sotto sono facoltative e valgono sia per Testi che per Audio/Video
                (restano salvate solo su questo dispositivo).
              </span>
            </div>
          )}

          <div className="ai-keys-grid">
            <div className="field-group" style={{ margin: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <label className="field-label" style={{ margin: 0 }}>
                  Groq API Key {workerAiStatus.groq ? '(opzionale)' : ''}
                </label>
                <button
                  type="button"
                  className="ai-inline-link"
                  style={{ fontSize: 11 }}
                  onClick={() => backend.openExternalUrl('https://console.groq.com/keys')}
                >
                  console.groq.com/keys <ExternalLink size={10} />
                </button>
              </div>
              <div className="ai-secret-row">
                <input
                  type={showGroqKey ? 'text' : 'password'}
                  className="text-input"
                  placeholder={
                    workerAiStatus.groq ? 'Opzionale (usa chiave condivisa)' : 'gsk_...'
                  }
                  value={aiConfig.groqApiKey}
                  onChange={(e) =>
                    setAiConfig((prev) => ({ ...prev, groqApiKey: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className="icon-btn-sm"
                  title={showGroqKey ? 'Nascondi chiave' : 'Mostra chiave'}
                  onClick={() => setShowGroqKey((v) => !v)}
                >
                  {showGroqKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <div className="field-group" style={{ margin: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <label className="field-label" style={{ margin: 0 }}>
                  Gemini API Key {workerAiStatus.gemini ? '(opzionale)' : ''}
                </label>
                <button
                  type="button"
                  className="ai-inline-link"
                  style={{ fontSize: 11 }}
                  onClick={() => backend.openExternalUrl('https://aistudio.google.com/apikey')}
                >
                  aistudio.google.com/apikey <ExternalLink size={10} />
                </button>
              </div>
              <div className="ai-secret-row">
                <input
                  type={showGeminiKey ? 'text' : 'password'}
                  className="text-input"
                  placeholder={
                    workerAiStatus.gemini ? 'Opzionale (usa chiave condivisa)' : 'AIza...'
                  }
                  value={aiConfig.geminiApiKey}
                  onChange={(e) =>
                    setAiConfig((prev) => ({ ...prev, geminiApiKey: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className="icon-btn-sm"
                  title={showGeminiKey ? 'Nascondi chiave' : 'Mostra chiave'}
                  onClick={() => setShowGeminiKey((v) => !v)}
                >
                  {showGeminiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </details>

      {aiTestMsg && (
        <div
          className={aiTestMsg.ok ? 'settings-update-banner' : 'error-banner'}
          style={{ margin: 0, fontSize: 12 }}
        >
          {aiTestMsg.text}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="pill-btn"
          disabled={aiTesting}
          onClick={handleTestAi}
        >
          <RefreshCw size={12} className={aiTesting ? 'spin' : ''} />
          {aiTesting ? 'Test in corso...' : 'Testa connessione'}
        </button>
        <button type="button" className="pill-btn primary" onClick={persistAiConfig}>
          {aiSaved ? <Check size={13} /> : <Sparkles size={13} />}
          {aiSaved ? 'Salvato!' : 'Salva impostazioni AI'}
        </button>
      </div>
    </>
  );
};
