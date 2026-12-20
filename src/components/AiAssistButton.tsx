import { AI_CONFIG_UPDATED_EVENT } from '../services/aiPreferences';
import { useAiModels } from './useAiModels';
import { AiModelPickerPill } from './AiModelPickerPill';
import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Sparkles,
  Settings,
  RefreshCw,
  Check,
  ChevronRight,
  Copy,
  CornerDownRight,
  Wand2,
  AlignLeft,
  Languages,
  List,
  ListChecks,
  Send,
  AlertCircle,
  ArrowLeft,
  FileAudio,
} from 'lucide-react';

const AudioTranscribeModal = lazy(() =>
  import('./AudioTranscribeModal').then((m) => ({ default: m.AudioTranscribeModal }))
);
import {
  AI_ACTIONS,
  TRANSLATE_LANGUAGES,
  doesModelSupportThinking,
  fetchWorkerAiStatus,
  getActiveAudioModelName,
  getActiveModelName,
  getCachedWorkerAiStatus,
  getGeminiThinkingLabel,
  getAvailableAiProvider,
  getProviderDisplayName,
  isAiProviderReady,
  loadAiConfig,
  markdownToNoteHtml,
  runAiTransform,
  type AiActionId,
  type AiConfig,
  type AiProvider,
  type WorkerAiStatus,
} from '../services/aiService';

export interface AiAssistButtonProps {
  variant?: 'pill' | 'icon';
  contextLabel: string;
  getSourceText: () => string;
  onApplyHtml: (html: string, mode: 'replace' | 'append') => void;
  onBeforeOpen?: () => void;
}

export const AiAssistButton: React.FC<AiAssistButtonProps> = ({
  variant = 'icon',
  contextLabel,
  getSourceText,
  onApplyHtml,
  onBeforeOpen,
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const [open, setOpen] = useState(false);
  const [transcribeOpen, setTranscribeOpen] = useState(false);
  const [configuredAi, setConfig] = useState<AiConfig>(() => loadAiConfig());
  const [providerOverride, setProvider] = useState<AiProvider | null>(null);
  const [audioProviderOverride, setAudioProvider] = useState<AiProvider | null>(null);
  const [modelOverride, setModelOverride] = useState<Partial<Record<AiProvider, string>>>({});
  const [audioModelOverride, setAudioModelOverride] = useState<Partial<Record<AiProvider, string>>>({});
  const [workerAiStatus, setWorkerAiStatus] = useState<WorkerAiStatus>(() =>
    getCachedWorkerAiStatus()
  );
  const [sourceText, setSourceText] = useState('');
  const [selectedAction, setSelectedAction] = useState<AiActionId | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [translatePickerOpen, setTranslatePickerOpen] = useState(false);
  const [translateLang, setTranslateLang] = useState('Inglese');
  const [customTranslateLang, setCustomTranslateLang] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMarkdown, setResultMarkdown] = useState<string | null>(null);
  const [copiedResult, setCopiedResult] = useState(false);

  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: 0, left: 8, maxHeight: 460, ready: false });

  const resultHtml = useMemo(
    () => (resultMarkdown ? markdownToNoteHtml(resultMarkdown) : ''),
    [resultMarkdown]
  );

  useEffect(() => {
    if (!open) {
      requestIdRef.current += 1;
      setLoading(false);
    }
  }, [open]);

  const handleToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    requestIdRef.current += 1;
    onBeforeOpen?.();
    const freshCfg = loadAiConfig();
    setConfig(freshCfg);
    setProvider(null);
    setAudioProvider(null);
    setModelOverride({});
    setAudioModelOverride({});
    setSourceText(getSourceText());
    setSelectedAction(null);
    setCustomPrompt('');
    setTranslatePickerOpen(false);
    setCustomTranslateLang('');
    setLoading(false);
    setError(null);
    setResultMarkdown(null);
    setOpen(true);
    void fetchWorkerAiStatus().then((status) => {
      if (mountedRef.current) setWorkerAiStatus(status);
    });
  };

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }

    let rafId = 0;

    const updatePosition = () => {
      const anchor = triggerRef.current;
      const menu = popoverRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const vv = window.visualViewport;
      const vpWidth = vv ? vv.width : window.innerWidth;
      const vpHeight = vv ? vv.height : window.innerHeight;
      const vpOffsetTop = vv ? vv.offsetTop : 0;
      const vpOffsetLeft = vv ? vv.offsetLeft : 0;

      const margin = 12;
      const maxAllowedHeight = Math.max(220, Math.floor(vpHeight - margin * 2));
      const menuRect = menu ? menu.getBoundingClientRect() : null;
      const menuWidth =
        menuRect && menuRect.width > 0 ? menuRect.width : Math.min(344, vpWidth - margin * 2);

      // Measure natural content height so we never underestimate the real menu height
      const headEl = menu?.querySelector('.ai-popover-head') as HTMLElement | null;
      const bodyEl = menu?.querySelector('.ai-popover-body') as HTMLElement | null;
      const measuredNatural =
        headEl && bodyEl
          ? headEl.offsetHeight + bodyEl.scrollHeight + 4
          : menu
            ? Math.max(menu.scrollHeight + 2, menuRect?.height || 0)
            : 410;
      const neededHeight = Math.min(Math.max(measuredNatural, 220), maxAllowedHeight);

      // Right-align with the trigger button, clamped inside horizontal viewport
      const desiredLeft = rect.right - menuWidth;
      const minLeft = vpOffsetLeft + margin;
      const maxLeft = Math.max(minLeft, vpOffsetLeft + vpWidth - menuWidth - margin);
      const left = Math.max(minLeft, Math.min(desiredLeft, maxLeft));

      const spaceBelow = vpOffsetTop + vpHeight - rect.bottom - margin - 6;
      const spaceAbove = rect.top - vpOffsetTop - margin - 6;

      let top: number;
      let maxHeight = maxAllowedHeight;

      if (spaceBelow >= neededHeight) {
        // Fits completely below trigger
        top = rect.bottom + 6;
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceBelow));
      } else if (spaceAbove >= neededHeight) {
        // Fits completely above trigger
        top = rect.top - neededHeight - 6;
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceAbove));
      } else if (spaceAbove > spaceBelow && spaceAbove >= 320) {
        // Better fit above
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceAbove));
        top = Math.max(vpOffsetTop + margin, rect.top - Math.min(neededHeight, maxHeight) - 6);
      } else {
        // Viewport is compact: clamp vertically so the entire menu stays fully visible
        top = Math.max(
          vpOffsetTop + margin,
          Math.min(rect.bottom + 6, vpOffsetTop + vpHeight - neededHeight - margin)
        );
        maxHeight = maxAllowedHeight;
      }

      const nextTop = Math.round(top);
      const nextLeft = Math.round(left);
      const nextMaxHeight = Math.round(maxHeight);
      setCoords((prev) =>
        prev.ready &&
        prev.top === nextTop &&
        prev.left === nextLeft &&
        prev.maxHeight === nextMaxHeight
          ? prev
          : {
              top: nextTop,
              left: nextLeft,
              maxHeight: nextMaxHeight,
              ready: true,
            }
      );
    };

    const schedulePosition = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updatePosition();
      });
    };

    updatePosition();
    schedulePosition();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && popoverRef.current) {
      ro = new ResizeObserver(schedulePosition);
      ro.observe(popoverRef.current);
    }
    window.addEventListener('resize', schedulePosition);
    window.addEventListener('scroll', schedulePosition, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', schedulePosition);
    window.visualViewport?.addEventListener('scroll', schedulePosition);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', schedulePosition);
      window.removeEventListener('scroll', schedulePosition, true);
      window.visualViewport?.removeEventListener('resize', schedulePosition);
      window.visualViewport?.removeEventListener('scroll', schedulePosition);
    };
  }, [open, loading, resultMarkdown, error]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[data-ai-model-menu="true"]')) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
      }
    };
    const onConfigUpdated = () => {
      const freshCfg = loadAiConfig();
      setConfig(freshCfg);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener(AI_CONFIG_UPDATED_EVENT, onConfigUpdated);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener(AI_CONFIG_UPDATED_EVENT, onConfigUpdated);
    };
  }, [open]);

  const openAiSettings = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'));
  };

  const {
    effective: config,
    groqModels,
    groqAudioModels,
    geminiModels,
    geminiAudioModels,
    loadingGroqModels,
    loadingGeminiModels,
  } = useAiModels(configuredAi, workerAiStatus, open);
  const provider = providerOverride ?? getAvailableAiProvider(config, config.provider, workerAiStatus);
  const audioProvider = audioProviderOverride ?? getAvailableAiProvider(config, config.audioProvider, workerAiStatus);
  const providerReady = isAiProviderReady(config, provider, workerAiStatus);
  const textModelOptions = provider === 'groq' ? groqModels : geminiModels;
  const audioModelOptions = audioProvider === 'groq' ? groqAudioModels : geminiAudioModels;
  const activeModel =
    modelOverride[provider] && textModelOptions.some((m) => m.value === modelOverride[provider])
      ? modelOverride[provider]!
      : getActiveModelName(config, provider);
  const activeAudioModel =
    audioModelOverride[audioProvider] && audioModelOptions.some((m) => m.value === audioModelOverride[audioProvider])
      ? audioModelOverride[audioProvider]!
      : getActiveAudioModelName(config, audioProvider);

  const executeAi = async (action: AiActionId, promptText?: string) => {
    const reqId = ++requestIdRef.current;
    setSelectedAction(action);
    setError(null);
    setLoading(true);
    try {
      const out = await runAiTransform({
        config,
        providerOverride: provider,
        modelOverride: activeModel,
        action,
        customPrompt: promptText ?? customPrompt,
        sourceText,
        contextTitle: contextLabel,
      });
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setResultMarkdown(out);
    } catch (err) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleCopyResult = async () => {
    if (!resultMarkdown) return;
    try {
      await navigator.clipboard.writeText(resultMarkdown);
      if (!mountedRef.current) return;
      setCopiedResult(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopiedResult(false);
      }, 1800);
    } catch {
      // ignore
    }
  };

  const handleApply = (mode: 'replace' | 'append') => {
    if (!resultHtml) return;
    onApplyHtml(resultHtml, mode);
    setOpen(false);
  };

  return (
    <>
      {variant === 'pill' ? (
        <button
          ref={triggerRef}
          type="button"
          className={`pill-btn ai-trigger-pill ${open ? 'tonal' : ''}`}
          style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
          title="Assistente AI (Groq / Gemini)"
          aria-haspopup="menu"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggle}
        >
          <Sparkles size={12} />
          AI
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className={`icon-btn-sm ai-trigger-icon ${open ? 'active-tonal' : ''}`}
          title="Assistente AI (Groq / Gemini)"
          aria-label="Assistente AI"
          aria-haspopup="menu"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggle}
        >
          <Sparkles size={12} />
        </button>
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            data-toolbar-popover="true"
            className="m3-dropdown-menu ai-popover-menu"
            role="dialog"
            aria-label="Menu Assistente AI"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              right: 'auto',
              bottom: 'auto',
              maxHeight: coords.maxHeight,
              zIndex: 4200,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
          >
            {/* Compact M3 Popover Header */}
            <div className="ai-popover-head">
              <div className="ai-popover-head-left">
                <Sparkles size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                <span className="ai-popover-title">Assistente AI</span>
              </div>
              <div className="ai-popover-head-right">
                <button
                  type="button"
                  className="icon-btn-sm"
                  style={{ width: 24, height: 24 }}
                  title="Impostazioni AI (Testi & Audio/Video)"
                  onClick={openAiSettings}
                >
                  <Settings size={13} />
                </button>
              </div>
            </div>

            <div className="ai-popover-body">
              {loading ? (
                <div className="ai-loading-box">
                  <RefreshCw size={14} className="spin" />
                  <span>
                    Elaborazione con {getProviderDisplayName(provider)} ({activeModel})...
                  </span>
                </div>
              ) : resultMarkdown ? (
                (() => {
                  const effectiveTranslateLang =
                    customTranslateLang.trim() || translateLang || 'Inglese';
                  return (
                    <div className="ai-result-card">
                      <div className="ai-result-header">
                        <button
                          type="button"
                          className="ai-back-btn"
                          onClick={() => {
                            setResultMarkdown(null);
                            if (selectedAction === 'translate') {
                              setTranslatePickerOpen(true);
                            }
                            setSelectedAction(null);
                            setError(null);
                          }}
                        >
                          <ArrowLeft size={12} />
                          {selectedAction === 'translate'
                            ? `Traduzione (${effectiveTranslateLang})`
                            : 'Azioni'}
                        </button>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                            onClick={handleCopyResult}
                          >
                            {copiedResult ? <Check size={11} /> : <Copy size={11} />}
                            {copiedResult ? 'Copiato' : 'Copia'}
                          </button>
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                            onClick={() =>
                              executeAi(
                                selectedAction || 'rewrite',
                                selectedAction === 'translate'
                                  ? effectiveTranslateLang
                                  : undefined
                              )
                            }
                          >
                            <RefreshCw size={11} />
                            Rigenera
                          </button>
                        </div>
                      </div>
                      <div
                        className="ai-result-preview ProseMirror"
                        dangerouslySetInnerHTML={{ __html: resultHtml }}
                      />
                      <div className="ai-result-footer">
                        <button
                          type="button"
                          className="pill-btn tonal"
                          style={{ height: 28, fontSize: 11.5 }}
                          onClick={() => handleApply('append')}
                        >
                          <CornerDownRight size={12} />
                          Inserisci sotto
                        </button>
                        <button
                          type="button"
                          className="pill-btn primary"
                          style={{ height: 28, fontSize: 11.5 }}
                          onClick={() => handleApply('replace')}
                        >
                          <Check size={12} />
                          Sostituisci
                        </button>
                      </div>
                    </div>
                  );
                })()
              ) : translatePickerOpen ? (
                /* Translate Language Picker (default: Inglese) */
                (() => {
                  const effectiveLang = customTranslateLang.trim() || translateLang || 'Inglese';
                  return (
                    <div className="ai-translate-subview">
                      <div className="ai-result-header">
                        <button
                          type="button"
                          className="ai-back-btn"
                          onClick={() => {
                            setTranslatePickerOpen(false);
                            setError(null);
                          }}
                        >
                          <ArrowLeft size={12} />
                          Traduci testo
                        </button>
                      </div>

                      <div className="ai-translate-hint">Scegli la lingua di destinazione:</div>

                      <div className="ai-translate-lang-grid" role="radiogroup" aria-label="Lingua traduzione">
                        {TRANSLATE_LANGUAGES.map((lang) => {
                          const isSelected = !customTranslateLang.trim() && translateLang === lang.code;
                          return (
                            <button
                              key={lang.code}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              className={`ai-translate-lang-chip ${isSelected ? 'active' : ''}`}
                              onClick={() => {
                                setTranslateLang(lang.code);
                                setCustomTranslateLang('');
                              }}
                            >
                              {lang.label}
                            </button>
                          );
                        })}
                      </div>

                      <form
                        className="ai-translate-custom-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!providerReady) return;
                          setTranslatePickerOpen(false);
                          void executeAi('translate', effectiveLang);
                        }}
                      >
                        <input
                          type="text"
                          className="text-input ai-popover-input"
                          placeholder="Altra lingua (es. Giapponese, Olandese)..."
                          value={customTranslateLang}
                          onChange={(e) => setCustomTranslateLang(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="pill-btn primary"
                          style={{ height: 32, fontSize: 12, width: '100%', justifyContent: 'center' }}
                          disabled={!providerReady}
                        >
                          <Languages size={13} />
                          Traduci in {effectiveLang}
                        </button>
                      </form>
                    </div>
                  );
                })()
              ) : (
                <>
                  {/* TEXT SECTION */}
                  <div className="ai-popover-section-head">
                    <span className="ai-popover-section-label">Testo</span>
                    <div className="ai-mini-segmented" role="radiogroup" aria-label="Provider AI per Testo">
                      {(['groq', 'gemini'] as AiProvider[]).map((p) => {
                        const ready = isAiProviderReady(config, p, workerAiStatus);
                        return (
                          <button
                            key={p}
                            type="button"
                            role="radio"
                            aria-checked={provider === p}
                            className={`ai-mini-seg-btn ${provider === p ? 'active' : ''}`}
                            title={`Testo · ${getProviderDisplayName(p)} (${getActiveModelName(config, p)})`}
                            onClick={() => {
                              setProvider(p);
                              setError(null);
                            }}
                          >
                            <span className={`ai-status-dot ${ready ? 'ready' : ''}`} />
                            {getProviderDisplayName(p)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {!providerReady && (
                    <div className="ai-setup-callout">
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7 }}>
                        <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                        <div style={{ fontSize: 11.5, lineHeight: 1.4 }}>
                          Inserisci la tua API Key gratuita per{' '}
                          <strong>{getProviderDisplayName(provider)}</strong> nelle Impostazioni.
                        </div>
                      </div>
                      <button
                        type="button"
                        className="pill-btn primary"
                        style={{ height: 26, fontSize: 11.5, alignSelf: 'flex-start' }}
                        onClick={openAiSettings}
                      >
                        <Settings size={11} />
                        Configura {getProviderDisplayName(provider)}
                      </button>
                    </div>
                  )}

                  {/* Uniform M3 action list — NO option pre-selected */}
                  <div className="ai-popover-actions" role="menu">
                    {AI_ACTIONS.map((act) => {
                      const actionIcon =
                        act.id === 'rewrite' ? (
                          <Wand2 size={14} />
                        ) : act.id === 'summarize_text' ? (
                          <AlignLeft size={14} />
                        ) : act.id === 'summarize' ? (
                          <List size={14} />
                        ) : (
                          <ListChecks size={14} />
                        );
                      return (
                        <button
                          key={act.id}
                          type="button"
                          role="menuitem"
                          className={`ai-popover-action-item ${
                            selectedAction === act.id ? 'active' : ''
                          }`}
                          disabled={!providerReady}
                          onClick={() => executeAi(act.id)}
                        >
                          <span className="ai-popover-action-icon">{actionIcon}</span>
                          <span className="ai-popover-action-text">
                            <span className="ai-popover-action-label">{act.label}</span>
                            <span className="ai-popover-action-desc">{act.shortDesc}</span>
                          </span>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      role="menuitem"
                      className={`ai-popover-action-item ${
                        selectedAction === 'translate' ? 'active' : ''
                      }`}
                      disabled={!providerReady}
                      onClick={() => {
                        setError(null);
                        setTranslatePickerOpen(true);
                      }}
                    >
                      <span className="ai-popover-action-icon">
                        <Languages size={14} />
                      </span>
                      <span className="ai-popover-action-text">
                        <span className="ai-popover-action-label">Traduci</span>
                        <span className="ai-popover-action-desc">
                          Scegli lingua (predefinito: {translateLang})
                        </span>
                      </span>
                      <ChevronRight size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    </button>
                  </div>

                  {/* Custom prompt inline */}
                  <form
                    className="ai-custom-prompt-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customPrompt.trim() || !providerReady) return;
                      executeAi('custom', customPrompt);
                    }}
                  >
                    <input
                      type="text"
                      className="text-input ai-popover-input"
                      placeholder="Richiesta libera (es. trasforma in email)..."
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="icon-btn-sm ai-send-btn"
                      title="Invia richiesta personalizzata"
                      disabled={!providerReady || !customPrompt.trim()}
                    >
                      <Send size={13} />
                    </button>
                  </form>

                  <div className="ai-popover-foot">
                    {(() => {
                      const hasThinking = doesModelSupportThinking(provider, activeModel);
                      const lvl =
                        provider === 'groq'
                          ? config.groqThinkingLevel
                          : config.geminiThinkingLevel;
                      const lvlLabel = getGeminiThinkingLabel(lvl);
                      const modelDesc = hasThinking ? `${activeModel} · ${lvlLabel}` : activeModel;
                      return (
                        <AiModelPickerPill
                          prefix="Testo:"
                          value={activeModel}
                          displayValue={modelDesc}
                          options={textModelOptions}
                          loading={provider === 'groq' ? loadingGroqModels : loadingGeminiModels}
                          ariaLabel={`Scegli modello testo (${getProviderDisplayName(provider)})`}
                          title={`Modello testo: ${getProviderDisplayName(provider)} · ${modelDesc} — clicca per cambiare`}
                          onSelect={(val) => {
                            setModelOverride((prev) => ({ ...prev, [provider]: val }));
                            setError(null);
                          }}
                        />
                      );
                    })()}
                  </div>

                  {/* VIDEO / AUDIO SECTION */}
                  <div className="ai-popover-media-section">
                    <div className="ai-popover-section-head">
                      <span className="ai-popover-section-label">Video / Audio</span>
                      <div
                        className="ai-mini-segmented"
                        role="radiogroup"
                        aria-label="Provider AI per Video e Audio"
                      >
                        {(['groq', 'gemini'] as AiProvider[]).map((p) => {
                          const ready = isAiProviderReady(config, p, workerAiStatus);
                          return (
                            <button
                              key={p}
                              type="button"
                              role="radio"
                              aria-checked={audioProvider === p}
                              className={`ai-mini-seg-btn ${audioProvider === p ? 'active' : ''}`}
                              title={`Audio/Video · ${getProviderDisplayName(p)} (${getActiveAudioModelName(config, p)})`}
                              onClick={() => setAudioProvider(p)}
                            >
                              <span className={`ai-status-dot ${ready ? 'ready' : ''}`} />
                              {getProviderDisplayName(p)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      className="ai-popover-action-item"
                      onClick={() => {
                        setOpen(false);
                        setTranscribeOpen(true);
                      }}
                    >
                      <span className="ai-popover-action-icon">
                        <FileAudio size={14} />
                      </span>
                      <span className="ai-popover-action-text">
                        <span className="ai-popover-action-label">Aggiungi video/audio</span>
                        <span className="ai-popover-action-desc">
                          Trascrivi un file o il microfono
                        </span>
                      </span>
                    </button>

                    <div className="ai-popover-foot" style={{ paddingTop: 0 }}>
                      <AiModelPickerPill
                        prefix="Audio/Video:"
                        value={activeAudioModel}
                        options={audioModelOptions}
                        loading={audioProvider === 'groq' ? loadingGroqModels : loadingGeminiModels}
                        ariaLabel={`Scegli modello Audio/Video (${getProviderDisplayName(audioProvider)})`}
                        title={`Modello Audio/Video: ${getProviderDisplayName(audioProvider)} · ${activeAudioModel} — clicca per cambiare`}
                        onSelect={(val) => {
                          setAudioModelOverride((prev) => ({ ...prev, [audioProvider]: val }));
                        }}
                      />
                    </div>
                  </div>
                </>
              )}

              {error && (
                <div className="error-banner" style={{ margin: 0, fontSize: 11.5, padding: '8px 10px' }}>
                  {error}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {transcribeOpen && (
        <Suspense fallback={null}>
          <AudioTranscribeModal
            open
            initialProvider={audioProvider}
            initialModel={activeAudioModel}
            onApplyHtml={onApplyHtml}
            onClose={() => setTranscribeOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
};
