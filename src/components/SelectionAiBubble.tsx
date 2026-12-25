import { AI_CONFIG_UPDATED_EVENT } from '../services/aiPreferences';
import { useAiModels } from './useAiModels';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import {
  AlertCircle,
  AlignLeft,
  ArrowLeft,
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  CornerDownRight,
  Languages,
  List,
  ListChecks,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  AI_ACTIONS,
  TRANSLATE_LANGUAGES,
  WORD_AI_ACTIONS,
  doesModelSupportThinking,
  fetchWorkerAiStatus,
  getActiveModelName,
  getCachedWorkerAiStatus,
  getGeminiThinkingLabel,
  getAvailableAiProvider,
  getProviderDisplayName,
  isAiProviderReady,
  loadAiConfig,
  markdownToNoteHtml,
  parseWordSuggestions,
  runAiTransform,
  type AiActionId,
  type AiConfig,
  type AiProvider,
  type WorkerAiStatus,
} from '../services/aiService';
import { setAiSelectionHighlight } from '../extensions/editorExtensions';

export interface SelectionAiBubbleProps {
  editor: Editor | null;
  contextLabel?: string;
}

interface SelectionSnapshot {
  from: number;
  to: number;
  text: string;
  mode: 'word' | 'text';
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    centerX: number;
  };
}

function isSingleWordSelection(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^[\p{L}\p{M}'’-]{2,40}$/u.test(trimmed);
}

function matchInitialCase(original: string, replacement: string): string {
  if (!original || !replacement) return replacement;
  const firstOrig = original[0];
  const firstRep = replacement[0];
  if (
    firstOrig === firstOrig.toUpperCase() &&
    firstOrig !== firstOrig.toLowerCase() &&
    original.slice(1) === original.slice(1).toLowerCase() &&
    firstRep === firstRep.toLowerCase()
  ) {
    return firstRep.toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function computeSelectionRect(
  editor: Editor,
  from: number,
  to: number
): SelectionSnapshot['anchorRect'] | null {
  try {
    const domSel = window.getSelection();
    if (
      domSel &&
      domSel.rangeCount > 0 &&
      !domSel.isCollapsed &&
      editor.view.dom.contains(domSel.anchorNode)
    ) {
      const range = domSel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          centerX: rect.left + rect.width / 2,
        };
      }
    }
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    const left = Math.min(start.left, end.left);
    const right = Math.max(start.right, end.right);
    const top = Math.min(start.top, end.top);
    const bottom = Math.max(start.bottom, end.bottom);
    return {
      top,
      bottom,
      left,
      right,
      centerX: (left + right) / 2,
    };
  } catch {
    return null;
  }
}

export const SelectionAiBubble: React.FC<SelectionAiBubbleProps> = ({
  editor,
  contextLabel = 'Selezione testo',
}) => {
  const bubbleRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isPointerSelectingRef = useRef(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const blurTimerRef = useRef<number | null>(null);
  const pointerUpRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      if (pointerUpRafRef.current !== null) {
        window.cancelAnimationFrame(pointerUpRafRef.current);
        pointerUpRafRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const [liveSelection, setLiveSelection] = useState<SelectionSnapshot | null>(null);
  const [lockedSelection, setLockedSelection] = useState<SelectionSnapshot | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const [configuredAi, setConfig] = useState<AiConfig>(() => loadAiConfig());
  const [providerOverride, setProvider] = useState<AiProvider | null>(null);
  const [workerAiStatus, setWorkerAiStatus] = useState<WorkerAiStatus>(() =>
    getCachedWorkerAiStatus()
  );
  const [selectedAction, setSelectedAction] = useState<AiActionId | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [translatePickerOpen, setTranslatePickerOpen] = useState(false);
  const [translateLang, setTranslateLang] = useState('Inglese');
  const [customTranslateLang, setCustomTranslateLang] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMarkdown, setResultMarkdown] = useState<string | null>(null);
  const [copiedResult, setCopiedResult] = useState(false);

  const [menuCoords, setMenuCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: 0, left: 8, maxHeight: 460, ready: false });

  const resultHtml = useMemo(
    () => (resultMarkdown ? markdownToNoteHtml(resultMarkdown) : ''),
    [resultMarkdown]
  );

  const wordSuggestions = useMemo(() => {
    if (
      !resultMarkdown ||
      !lockedSelection ||
      (selectedAction !== 'synonyms' && selectedAction !== 'antonyms')
    ) {
      return [];
    }
    return parseWordSuggestions(resultMarkdown, lockedSelection.text);
  }, [resultMarkdown, lockedSelection, selectedAction]);

  const readSelectionFromEditor = useCallback((): SelectionSnapshot | null => {
    if (!editor || editor.isDestroyed) return null;
    const { from, to, empty } = editor.state.selection;
    if (empty || to <= from) return null;
    const raw = editor.state.doc.textBetween(from, to, '\n');
    const trimmed = raw.trim();
    if (trimmed.length < 2) return null;

    // Trim leading/trailing whitespace via actual text nodes so multi-node ProseMirror positions stay exact
    let effFrom: number | null = null;
    let effTo: number | null = null;
    editor.state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText || !node.text) return;
      const start = Math.max(from, pos);
      const end = Math.min(to, pos + node.text.length);
      if (end <= start) return;
      const slice = node.text.slice(start - pos, end - pos);
      const firstNonWs = slice.search(/\S/);
      if (firstNonWs === -1) return;
      const lastNonWs = slice.trimEnd().length - 1;
      const nodeEffFrom = start + firstNonWs;
      const nodeEffTo = start + lastNonWs + 1;
      if (effFrom === null) effFrom = nodeEffFrom;
      effTo = nodeEffTo;
    });
    if (effFrom === null || effTo === null || effTo <= effFrom) return null;

    const anchorRect = computeSelectionRect(editor, effFrom, effTo);
    if (!anchorRect) return null;

    return {
      from: effFrom,
      to: effTo,
      text: trimmed,
      mode: isSingleWordSelection(trimmed) ? 'word' : 'text',
      anchorRect,
    };
  }, [editor]);

  // Track selection changes inside this editor (without jittering while dragging)
  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setLiveSelection(null);
      return;
    }

    const sync = () => {
      if (isPointerSelectingRef.current) return;
      const snap = readSelectionFromEditor();
      setLiveSelection(snap);
    };

    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && (bubbleRef.current?.contains(target) || popoverRef.current?.contains(target))) {
        return;
      }
      if (editor.view.dom.contains(target)) {
        isPointerSelectingRef.current = true;
        setLiveSelection(null);
      }
    };

    const onTouchStart = (ev: TouchEvent) => {
      const target = ev.target as Node | null;
      if (target && (bubbleRef.current?.contains(target) || popoverRef.current?.contains(target))) {
        return;
      }
      isPointerSelectingRef.current = true;
    };

    const onPointerUp = () => {
      if (isPointerSelectingRef.current) {
        isPointerSelectingRef.current = false;
        if (pointerUpRafRef.current !== null) {
          window.cancelAnimationFrame(pointerUpRafRef.current);
        }
        pointerUpRafRef.current = window.requestAnimationFrame(() => {
          pointerUpRafRef.current = null;
          sync();
        });
      }
    };

    const onScroll = () => {
      if (!menuOpen) {
        sync();
      }
    };

    const onBlur = () => {
      // Keep selection if user is interacting with the floating bubble or popover
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!mountedRef.current) return;
        const active = document.activeElement;
        if (
          active &&
          (bubbleRef.current?.contains(active) || popoverRef.current?.contains(active))
        ) {
          return;
        }
        if (!menuOpen) {
          setLiveSelection(null);
        }
      }, 120);
    };

    editor.on('selectionUpdate', sync);
    editor.on('blur', onBlur);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('mouseup', onPointerUp);
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onPointerUp, { passive: true });
    document.addEventListener('touchcancel', onPointerUp, { passive: true });
    window.addEventListener('scroll', onScroll, true);

    return () => {
      editor.off('selectionUpdate', sync);
      editor.off('blur', onBlur);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('mouseup', onPointerUp);
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchend', onPointerUp);
      document.removeEventListener('touchcancel', onPointerUp);
      window.removeEventListener('scroll', onScroll, true);
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      if (pointerUpRafRef.current !== null) {
        window.cancelAnimationFrame(pointerUpRafRef.current);
        pointerUpRafRef.current = null;
      }
    };
  }, [editor, menuOpen, readSelectionFromEditor]);

  // Reset if editor changes or is destroyed
  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      requestIdRef.current += 1;
      setMenuOpen(false);
      setLoading(false);
      setLockedSelection(null);
      setLiveSelection(null);
    }
  }, [editor]);

  // Invalidate any in-flight AI request whenever the popover closes
  useEffect(() => {
    if (!menuOpen) {
      requestIdRef.current += 1;
      setLoading(false);
    }
  }, [menuOpen]);

  // Keep the targeted text range visually highlighted in the editor even when focus moves to the custom prompt input
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (menuOpen && lockedSelection) {
      setAiSelectionHighlight(editor, {
        from: lockedSelection.from,
        to: lockedSelection.to,
      });
    } else {
      setAiSelectionHighlight(editor, null);
    }
    return () => {
      if (editor && !editor.isDestroyed) {
        setAiSelectionHighlight(editor, null);
      }
    };
  }, [editor, menuOpen, lockedSelection]);

  const handleOpenMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const snap = readSelectionFromEditor() || liveSelection;
    if (!snap) return;

    requestIdRef.current += 1;
    const freshCfg = loadAiConfig();
    setConfig(freshCfg);
    setProvider(null);
    setLockedSelection(snap);
    setSelectedAction(null);
    setCustomPrompt('');
    setTranslatePickerOpen(false);
    setCustomTranslateLang('');
    setLoading(false);
    setError(null);
    setResultMarkdown(null);
    setMenuOpen(true);

    void fetchWorkerAiStatus().then((status) => {
      if (mountedRef.current) setWorkerAiStatus(status);
    });
  };

  // Position the AI popover cleanly inside the viewport (never cut off!)
  useLayoutEffect(() => {
    if (!menuOpen || !lockedSelection) {
      setMenuCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }

    const updatePosition = () => {
      const menu = popoverRef.current;
      const anchor = lockedSelection.anchorRect;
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

      const headEl = menu?.querySelector('.ai-popover-head') as HTMLElement | null;
      const bodyEl = menu?.querySelector('.ai-popover-body') as HTMLElement | null;
      const measuredNatural =
        headEl && bodyEl
          ? headEl.offsetHeight + bodyEl.scrollHeight + 4
          : menu
            ? Math.max(menu.scrollHeight + 2, menuRect?.height || 0)
            : 380;
      const neededHeight = Math.min(Math.max(measuredNatural, 200), maxAllowedHeight);

      const desiredLeft = anchor.centerX - menuWidth / 2;
      const minLeft = vpOffsetLeft + margin;
      const maxLeft = Math.max(minLeft, vpOffsetLeft + vpWidth - menuWidth - margin);
      const left = Math.max(minLeft, Math.min(desiredLeft, maxLeft));

      const spaceBelow = vpOffsetTop + vpHeight - anchor.bottom - margin - 8;
      const spaceAbove = anchor.top - vpOffsetTop - margin - 8;

      let top: number;
      let maxHeight = maxAllowedHeight;

      if (spaceBelow >= neededHeight) {
        top = anchor.bottom + 8;
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceBelow));
      } else if (spaceAbove >= neededHeight) {
        top = anchor.top - neededHeight - 8;
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceAbove));
      } else if (spaceAbove > spaceBelow && spaceAbove >= 300) {
        maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceAbove));
        top = Math.max(vpOffsetTop + margin, anchor.top - Math.min(neededHeight, maxHeight) - 8);
      } else {
        top = Math.max(
          vpOffsetTop + margin,
          Math.min(anchor.bottom + 8, vpOffsetTop + vpHeight - neededHeight - margin)
        );
        maxHeight = maxAllowedHeight;
      }

      setMenuCoords({
        top: Math.round(top),
        left: Math.round(left),
        maxHeight: Math.round(maxHeight),
        ready: true,
      });
    };

    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && popoverRef.current) {
      ro = new ResizeObserver(updatePosition);
      ro.observe(popoverRef.current);
    }
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [menuOpen, lockedSelection, loading, resultMarkdown, error]);

  // Close popover on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (bubbleRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setMenuOpen(false);
      }
    };
    const onConfigUpdated = () => setConfig(loadAiConfig());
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
  }, [menuOpen]);

  const openAiSettings = () => {
    setMenuOpen(false);
    window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'));
  };

  const { effective: config } = useAiModels(configuredAi, workerAiStatus, menuOpen);
  const provider = providerOverride ?? getAvailableAiProvider(config, config.provider, workerAiStatus);
  const providerReady = isAiProviderReady(config, provider, workerAiStatus);
  const activeModel = getActiveModelName(config, provider);

  const executeAi = async (action: AiActionId, promptText?: string) => {
    if (!lockedSelection) return;
    const reqId = ++requestIdRef.current;
    setSelectedAction(action);
    setError(null);
    setLoading(true);
    try {
      const out = await runAiTransform({
        config,
        providerOverride: provider,
        action,
        customPrompt: promptText ?? customPrompt,
        sourceText: lockedSelection.text,
        contextTitle:
          lockedSelection.mode === 'word'
            ? `Parola selezionata in ${contextLabel}`
            : `Testo selezionato in ${contextLabel}`,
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

  const replaceWithWord = (word: string) => {
    if (!editor || editor.isDestroyed || !lockedSelection) return;
    const finalWord = matchInitialCase(lockedSelection.text, word);
    const maxPos = editor.state.doc.content.size;
    const from = Math.min(lockedSelection.from, maxPos);
    const to = Math.min(lockedSelection.to, maxPos);
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, finalWord)
      .run();
    setMenuOpen(false);
    setLiveSelection(null);
  };

  const applySelectionResult = (mode: 'replace' | 'append') => {
    if (!editor || editor.isDestroyed || !lockedSelection || !resultMarkdown) return;
    const maxPos = editor.state.doc.content.size;
    const from = Math.min(lockedSelection.from, maxPos);
    const to = Math.min(lockedSelection.to, maxPos);

    const trimmedMd = resultMarkdown.trim();
    const isSinglePlainLine =
      !trimmedMd.includes('\n') &&
      !/^(#{1,3}\s|[-*•]\s|\d+[.)]\s|- \[[ xX]\])/.test(trimmedMd);

    let payload = resultHtml;
    if (isSinglePlainLine) {
      const match = resultHtml.match(/^<p>([\s\S]*)<\/p>$/i);
      if (match) payload = match[1];
    }

    if (mode === 'replace') {
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, payload)
        .run();
    } else {
      const appendContent = isSinglePlainLine ? ` ${payload}` : payload;
      editor
        .chain()
        .focus()
        .insertContentAt(to, appendContent)
        .run();
    }
    setMenuOpen(false);
    setLiveSelection(null);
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

  if (typeof document === 'undefined') return null;

  // Compute floating trigger pill coordinates right above the highlighted text
  const showTriggerPill = Boolean(liveSelection && !menuOpen);
  let pillTop = 0;
  let pillLeft = 0;
  if (showTriggerPill && liveSelection) {
    const vv = window.visualViewport;
    const vpWidth = vv ? vv.width : window.innerWidth;
    const vpOffsetTop = vv ? vv.offsetTop : 0;
    const vpOffsetLeft = vv ? vv.offsetLeft : 0;
    const pillHeight = 24;
    const pillHalfWidth = 24;
    const isMobileViewport = window.innerWidth <= 768;
    const vpHeight = vv ? vv.height : window.innerHeight;
    if (isMobileViewport) {
      // On iOS/Android, place the AI pill BELOW the selected text so it never overlaps
      // the OS native Cut / Copy / Paste callout bar that sits directly above the selection.
      const preferredBelow = liveSelection.anchorRect.bottom + 14;
      pillTop =
        preferredBelow + pillHeight > vpOffsetTop + vpHeight - 8
          ? Math.max(vpOffsetTop + 8, liveSelection.anchorRect.top - pillHeight - 52)
          : preferredBelow;
    } else {
      const preferredTop = liveSelection.anchorRect.top - pillHeight - 6;
      pillTop =
        preferredTop < vpOffsetTop + 8
          ? liveSelection.anchorRect.bottom + 6
          : preferredTop;
    }
    pillLeft = Math.max(
      vpOffsetLeft + pillHalfWidth + 8,
      Math.min(liveSelection.anchorRect.centerX, vpOffsetLeft + vpWidth - pillHalfWidth - 8)
    );
  }

  return (
    <>
      {showTriggerPill &&
        liveSelection &&
        createPortal(
          <button
            ref={bubbleRef}
            type="button"
            data-toolbar-popover="true"
            className="selection-ai-pill"
            title={
              liveSelection.mode === 'word'
                ? `Assistente AI per «${liveSelection.text}» (Sinonimi, Contrari, Significato, Traduci)`
                : 'Assistente AI sul testo selezionato'
            }
            aria-label="Assistente AI sulla selezione"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={handleOpenMenu}
            style={{
              position: 'fixed',
              top: Math.round(pillTop),
              left: Math.round(pillLeft),
              transform: 'translateX(-50%)',
              zIndex: 4150,
            }}
          >
            <Sparkles size={11} />
            <span>AI</span>
          </button>,
          document.body
        )}

      {menuOpen &&
        lockedSelection &&
        createPortal(
          <div
            ref={popoverRef}
            data-toolbar-popover="true"
            className="m3-dropdown-menu ai-popover-menu"
            role="dialog"
            aria-label="Assistente AI sulla selezione"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: menuCoords.top,
              left: menuCoords.left,
              right: 'auto',
              bottom: 'auto',
              maxHeight: menuCoords.maxHeight,
              zIndex: 4250,
              visibility: menuCoords.ready ? 'visible' : 'hidden',
            }}
          >
            {/* Header */}
            <div className="ai-popover-head">
              <div className="ai-popover-head-left">
                <Sparkles size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                <span className="ai-popover-title">Assistente AI</span>
                <span className="selection-ai-scope-badge" title={lockedSelection.text}>
                  {lockedSelection.mode === 'word' ? `«${lockedSelection.text}»` : 'Selezione'}
                </span>
              </div>
              <div className="ai-popover-head-right">
                <div className="ai-mini-segmented" role="radiogroup" aria-label="Provider AI">
                  {(['groq', 'gemini'] as AiProvider[]).map((p) => {
                    const ready = isAiProviderReady(config, p, workerAiStatus);
                    return (
                      <button
                        key={p}
                        type="button"
                        role="radio"
                        aria-checked={provider === p}
                        className={`ai-mini-seg-btn ${provider === p ? 'active' : ''}`}
                        title={`${getProviderDisplayName(p)} · ${getActiveModelName(config, p)}`}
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
                <button
                  type="button"
                  className="icon-btn-sm"
                  style={{ width: 24, height: 24 }}
                  title="Impostazioni AI (Groq / Gemini)"
                  onClick={openAiSettings}
                >
                  <Settings size={13} />
                </button>
              </div>
            </div>

            <div className="ai-popover-body">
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

              {loading ? (
                <div className="ai-loading-box">
                  <RefreshCw size={14} className="spin" />
                  <span>
                    Elaborazione con {getProviderDisplayName(provider)} ({activeModel})...
                  </span>
                </div>
              ) : resultMarkdown &&
                (selectedAction === 'synonyms' || selectedAction === 'antonyms') &&
                wordSuggestions.length > 0 ? (
                /* 1-click Word Suggestions (Synonyms / Antonyms) */
                <div className="ai-result-card">
                  <div className="ai-result-header">
                    <button
                      type="button"
                      className="ai-back-btn"
                      onClick={() => {
                        setResultMarkdown(null);
                        setSelectedAction(null);
                        setError(null);
                      }}
                    >
                      <ArrowLeft size={12} />
                      {selectedAction === 'synonyms' ? 'Sinonimi' : 'Contrari'}
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => executeAi(selectedAction)}
                    >
                      <RefreshCw size={11} />
                      Altri
                    </button>
                  </div>
                  <div className="selection-ai-chips-hint">
                    Clicca una parola per sostituire <strong>«{lockedSelection.text}»</strong>:
                  </div>
                  <div className="selection-ai-word-chips">
                    {wordSuggestions.map((word) => (
                      <button
                        key={word}
                        type="button"
                        className="selection-ai-word-chip"
                        onClick={() => replaceWithWord(word)}
                      >
                        {matchInitialCase(lockedSelection.text, word)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : resultMarkdown ? (
                /* Standard AI preview applied ONLY to the selected text range */
                (() => {
                  const effectiveTranslateLang =
                    customTranslateLang.trim() || translateLang || 'Inglese';
                  const backLabel =
                    selectedAction === 'meaning'
                      ? 'Significato'
                      : selectedAction === 'translate'
                        ? `Traduzione (${effectiveTranslateLang})`
                        : 'Azioni';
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
                          {backLabel}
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
                          className={`pill-btn ${selectedAction === 'meaning' ? 'primary' : 'tonal'}`}
                          style={{ height: 28, fontSize: 11.5 }}
                          onClick={() => applySelectionResult('append')}
                        >
                          <CornerDownRight size={12} />
                          Inserisci dopo
                        </button>
                        {selectedAction !== 'meaning' && (
                          <button
                            type="button"
                            className="pill-btn primary"
                            style={{ height: 28, fontSize: 11.5 }}
                            onClick={() => applySelectionResult('replace')}
                          >
                            <Check size={12} />
                            Sostituisci selezione
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()
              ) : translatePickerOpen ? (
                /* Translate Language Picker (default: Inglese) — works for both word and text selection */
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
                          {lockedSelection.mode === 'word'
                            ? `Traduci «${lockedSelection.text}»`
                            : 'Traduci selezione'}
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
              ) : lockedSelection.mode === 'word' ? (
                /* Single Word Mode: Sinonimi, Contrari, Significato, Traduci + free prompt */
                <>
                  <div className="ai-popover-actions" role="menu">
                    {WORD_AI_ACTIONS.map((act) => (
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
                        <span className="ai-popover-action-icon">
                          {act.id === 'synonyms' ? (
                            <BookOpen size={14} />
                          ) : act.id === 'antonyms' ? (
                            <ArrowLeftRight size={14} />
                          ) : (
                            <BookMarked size={14} />
                          )}
                        </span>
                        <span className="ai-popover-action-text">
                          <span className="ai-popover-action-label">{act.label}</span>
                          <span className="ai-popover-action-desc">{act.shortDesc}</span>
                        </span>
                      </button>
                    ))}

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
                      placeholder={`Chiedi su «${lockedSelection.text}»...`}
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
                      return (
                        <span
                          className="ai-model-inline"
                          title={
                            hasThinking
                              ? `Modello attivo: ${activeModel} · Ragionamento: ${lvlLabel}`
                              : `Modello attivo: ${activeModel}`
                          }
                        >
                          {hasThinking ? `${activeModel} · ${lvlLabel}` : activeModel}
                        </span>
                      );
                    })()}
                  </div>
                </>
              ) : (
                /* Continuous Text Mode: Full AI menu scoped ONLY to selection */
                <>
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
                      placeholder="Richiesta libera sulla selezione..."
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
                      return (
                        <span
                          className="ai-model-inline"
                          title={
                            hasThinking
                              ? `Modello attivo: ${activeModel} · Ragionamento: ${lvlLabel}`
                              : `Modello attivo: ${activeModel}`
                          }
                        >
                          {hasThinking ? `${activeModel} · ${lvlLabel}` : activeModel}
                        </span>
                      );
                    })()}
                  </div>
                </>
              )}

              {error && (
                <div
                  className="error-banner"
                  style={{ margin: 0, fontSize: 11.5, padding: '8px 10px' }}
                >
                  {error}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
