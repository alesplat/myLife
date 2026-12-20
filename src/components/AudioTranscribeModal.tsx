import { AI_CONFIG_UPDATED_EVENT } from '../services/aiPreferences';
import { useAiModels } from './useAiModels';
import { AiModelPickerPill } from './AiModelPickerPill';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import {
  AlertCircle,
  Check,
  Copy,
  FileAudio,
  Film,
  Mic,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  fetchWorkerAiStatus,
  getActiveAudioModelName,
  getCachedWorkerAiStatus,
  getAvailableAiProvider,
  getProviderDisplayName,
  isAiProviderReady,
  loadAiConfig,
  markdownToNoteHtml,
  type AiConfig,
  type AiProvider,
  type WorkerAiStatus,
} from '../services/aiService';
import {
  transcribeMediaFile,
  type TranscriptionLanguage,
} from '../services/transcriptionService';
import { formatDurationSeconds, formatFileSize } from '../utils/audioExtractor';

export interface AudioTranscribeModalProps {
  open: boolean;
  editor?: Editor | null;
  onApplyHtml?: (html: string, mode: 'replace' | 'append') => void;
  initialProvider?: AiProvider;
  initialModel?: string;
  onClose: () => void;
  onInserted?: () => void;
}

const ACCEPTED_MEDIA =
  'video/*,audio/*,.mp4,.mov,.webm,.mkv,.m4v,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac';

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export const AudioTranscribeModal: React.FC<AudioTranscribeModalProps> = ({
  open,
  editor = null,
  onApplyHtml,
  initialProvider,
  initialModel,
  onClose,
  onInserted,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const startingMicRef = useRef<boolean>(false);
  const openRef = useRef<boolean>(open);
  openRef.current = open;
  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [configuredAi, setConfig] = useState<AiConfig>(() => loadAiConfig());
  const [workerAiStatus, setWorkerAiStatus] = useState<WorkerAiStatus>(() =>
    getCachedWorkerAiStatus()
  );
  const [providerOverride, setProvider] = useState<AiProvider | null>(null);
  const [modelOverride, setModelOverride] = useState<Partial<Record<AiProvider, string>>>({});

  const [inputTab, setInputTab] = useState<'file' | 'mic'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileFromMic, setSelectedFileFromMic] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  const [language, setLanguage] = useState<TranscriptionLanguage>('auto');

  const [loading, setLoading] = useState(false);
  const [showInterruptConfirm, setShowInterruptConfirm] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [resultMarkdown, setResultMarkdown] = useState<string | null>(null);
  const [resultMeta, setResultMeta] = useState<{
    durationSec: number;
    chunksCount: number;
    providerUsed: AiProvider;
    modelUsed: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Must be called unconditionally before any early return (Rules of Hooks)
  const {
    effective: config,
    groqAudioModels,
    geminiAudioModels,
    loadingGroqModels,
    loadingGeminiModels,
  } = useAiModels(configuredAi, workerAiStatus, open);

  const resultHtml = useMemo(
    () => (resultMarkdown ? markdownToNoteHtml(resultMarkdown) : ''),
    [resultMarkdown]
  );

  const stopRecordingCleanup = () => {
    startingMicRef.current = false;
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
    }
    recordedChunksRef.current = [];
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  };

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Refresh AI config & worker status when modal opens, and clean up media on close
  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      stopRecordingCleanup();
      setSelectedFile(null);
      setSelectedFileFromMic(false);
      setResultMarkdown(null);
      setResultMeta(null);
      setError(null);
      setLoading(false);
      setShowInterruptConfirm(false);
      setProgressPct(0);
      setProgressStage('');
      setDragActive(false);
      setRecordingSec(0);
      setCopied(false);
      return;
    }

    let cancelled = false;
    const freshCfg = loadAiConfig();
    setConfig(freshCfg);

    setWorkerAiStatus(getCachedWorkerAiStatus());
    setProvider(null);
    const seedProvider = initialProvider ?? freshCfg.audioProvider;
    setModelOverride(initialModel ? { [seedProvider]: initialModel } : {});
    void fetchWorkerAiStatus().then((status) => {
      if (!cancelled && mountedRef.current) setWorkerAiStatus(status);
    });

    const onConfigUpdated = () => setConfig(loadAiConfig());
    window.addEventListener(AI_CONFIG_UPDATED_EVENT, onConfigUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(AI_CONFIG_UPDATED_EVENT, onConfigUpdated);
    };
  }, [open, initialProvider, initialModel]);

  // If transcription finishes while the interrupt prompt is open, automatically dismiss the prompt
  useEffect(() => {
    if (!loading && !isRecording && showInterruptConfirm) {
      setShowInterruptConfirm(false);
    }
  }, [loading, isRecording, showInterruptConfirm]);

  // Escape key closes modal or asks for confirmation while transcribing/recording
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (showInterruptConfirm) {
          setShowInterruptConfirm(false);
        } else if (loading || isRecording) {
          setShowInterruptConfirm(true);
        } else {
          onCloseRef.current();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, loading, isRecording, showInterruptConfirm]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      stopRecordingCleanup();
    };
  }, []);

  if (!open || typeof document === 'undefined') return null;

  const provider = providerOverride ?? getAvailableAiProvider(config, initialProvider ?? config.audioProvider, workerAiStatus);
  const providerReady = isAiProviderReady(config, provider, workerAiStatus);
  const audioModelOptions = provider === 'groq' ? groqAudioModels : geminiAudioModels;
  const activeModelLabel =
    modelOverride[provider] && audioModelOptions.some((m) => m.value === modelOverride[provider])
      ? modelOverride[provider]!
      : getActiveAudioModelName(config, provider);

  const isVideoSelected = Boolean(
    selectedFile &&
      (selectedFile.type.startsWith('video/') ||
        /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(selectedFile.name))
  );

  const handleSelectFile = (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setResultMarkdown(null);
    setResultMeta(null);
    setSelectedFile(file);
    setSelectedFileFromMic(false);
  };

  const startMicRecording = async () => {
    if (startingMicRef.current || isRecording || loading) return;
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('La registrazione dal microfono non è supportata su questo browser/dispositivo.');
      return;
    }
    startingMicRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!openRef.current || !mountedRef.current || !startingMicRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;
      recordedChunksRef.current = [];

      const mimeType = pickSupportedRecorderMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        if (!openRef.current || !mountedRef.current) return;
        if (chunks.length > 0) {
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const ext = finalMime.includes('mp4')
            ? 'm4a'
            : finalMime.includes('ogg')
              ? 'ogg'
              : 'webm';
          const blob = new Blob(chunks, { type: finalMime });
          const now = new Date();
          const stamp = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
          const recordedFile = new File([blob], `registrazione_${stamp}.${ext}`, {
            type: finalMime,
          });
          setSelectedFile(recordedFile);
          setSelectedFileFromMic(true);
          setResultMarkdown(null);
          setResultMeta(null);
        }
      };

      mediaRecorderRef.current = recorder;
      setSelectedFile(null);
      setSelectedFileFromMic(false);
      setResultMarkdown(null);
      setResultMeta(null);
      setRecordingSec(0);
      setIsRecording(true);
      recorder.start(250);
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopRecordingCleanup();
      if (!openRef.current || !mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        /denied|permission|notallowed/i.test(msg)
          ? 'Permesso microfono negato. Consenti l’accesso al microfono dal browser per registrare.'
          : `Impossibile avviare il microfono: ${msg}`
      );
    } finally {
      startingMicRef.current = false;
    }
  };

  const stopMicRecording = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleRunTranscribe = async () => {
    if (!selectedFile || !providerReady || loading) return;
    setError(null);
    setResultMarkdown(null);
    setResultMeta(null);
    setLoading(true);
    setProgressPct(4);
    setProgressStage('Avvio elaborazione...');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const effectiveConfig: AiConfig =
        provider === 'groq'
          ? { ...config, groqAudioModel: activeModelLabel }
          : { ...config, geminiAudioModel: activeModelLabel };
      const res = await transcribeMediaFile({
        file: selectedFile,
        config: effectiveConfig,
        provider,
        language,
        signal: controller.signal,
        onProgress: (pct, label) => {
          setProgressPct(pct);
          setProgressStage(label);
        },
      });
      if (!mountedRef.current || !openRef.current) return;
      setResultMarkdown(res.markdown);
      setResultMeta({
        durationSec: res.durationSec,
        chunksCount: res.chunksCount,
        providerUsed: res.providerUsed,
        modelUsed: res.modelUsed,
      });
    } catch (err) {
      if (!mountedRef.current || !openRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Trascrizione annullata.');
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      if (mountedRef.current) setLoading(false);
    }
  };

  const handleCancelTranscribe = () => {
    abortRef.current?.abort();
  };

  const canInsert = Boolean((editor && !editor.isDestroyed) || onApplyHtml);

  const handleInsertIntoNote = () => {
    if (!resultHtml || !canInsert) return;
    if (editor && !editor.isDestroyed) {
      editor.chain().focus().insertContent(resultHtml).run();
    } else if (onApplyHtml) {
      onApplyHtml(resultHtml, 'append');
    }
    onInserted?.();
    onClose();
  };

  const handleCopyResult = async () => {
    if (!resultMarkdown) return;
    try {
      await navigator.clipboard.writeText(resultMarkdown);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, 1800);
    } catch {
      setError('Impossibile copiare negli appunti.');
    }
  };

  const openAiSettings = () => {
    onClose();
    window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'));
  };

  const requestClose = () => {
    if (loading || isRecording) {
      setShowInterruptConfirm(true);
      return;
    }
    stopRecordingCleanup();
    onClose();
  };

  const confirmInterruptAndClose = () => {
    setShowInterruptConfirm(false);
    abortRef.current?.abort();
    abortRef.current = null;
    stopRecordingCleanup();
    onClose();
  };

  return createPortal(
    <div
      className="modal-overlay transcribe-modal-backdrop"
      data-toolbar-popover="true"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          requestClose();
        }
      }}
    >
      <div
        className="modal-card transcribe-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Trascrivi video o audio"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="transcribe-modal-head">
          <div className="transcribe-modal-title-wrap">
            <span className="transcribe-modal-icon">
              <FileAudio size={17} />
            </span>
            <div>
              <h3 className="transcribe-modal-title">Trascrivi Video / Audio</h3>
              <p className="transcribe-modal-subtitle">
                Il file non viene salvato: nella nota viene salvata solo la trascrizione
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn-sm"
            title="Chiudi"
            aria-label="Chiudi finestra trascrizione"
            onClick={requestClose}
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="transcribe-modal-body">
          {/* Provider bar */}
          <div className="transcribe-provider-bar">
            <div className="transcribe-provider-left">
              <span className="transcribe-field-label">Motore AI</span>
              <div className="ai-mini-segmented" role="radiogroup" aria-label="Motore trascrizione">
                {(['groq', 'gemini'] as AiProvider[]).map((p) => {
                  const ready = isAiProviderReady(config, p, workerAiStatus);
                  return (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={provider === p}
                      className={`ai-mini-seg-btn ${provider === p ? 'active' : ''}`}
                      disabled={loading}
                      onClick={() => {
                        setProvider(p);
                        setError(null);
                      }}
                    >
                      <span className={`ai-status-dot ${ready ? 'ready' : ''}`} />
                      {p === 'groq' ? 'Groq · Whisper' : 'Gemini · Audio'}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="transcribe-provider-right">
              <AiModelPickerPill
                value={activeModelLabel}
                options={audioModelOptions}
                loading={provider === 'groq' ? loadingGroqModels : loadingGeminiModels}
                disabled={loading || isRecording}
                ariaLabel={`Scegli modello Audio/Video (${getProviderDisplayName(provider)})`}
                title={`Modello: ${activeModelLabel} — clicca per cambiare`}
                onSelect={(val) => {
                  setModelOverride((prev) => ({ ...prev, [provider]: val }));
                  setError(null);
                }}
              />
              <button
                type="button"
                className="icon-btn-sm"
                title="Impostazioni AI (Groq / Gemini)"
                disabled={loading}
                onClick={openAiSettings}
              >
                <Settings size={13} />
              </button>
            </div>
          </div>

          {!providerReady && (
            <div className="ai-setup-callout">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7 }}>
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 12, lineHeight: 1.45 }}>
                  Per usare <strong>{getProviderDisplayName(provider)}</strong> inserisci la tua
                  API Key gratuita nelle Impostazioni AI (oppure seleziona l’altro motore se già
                  pronto).
                </div>
              </div>
              <button
                type="button"
                className="pill-btn primary"
                style={{ height: 28, fontSize: 11.5, alignSelf: 'flex-start' }}
                onClick={openAiSettings}
              >
                <Settings size={12} />
                Apri Impostazioni AI
              </button>
            </div>
          )}

          {/* Result Preview View */}
          {resultMarkdown ? (
            <div className="transcribe-result-wrap">
              <div className="transcribe-result-meta">
                <span>
                  Pronto · {getProviderDisplayName(resultMeta?.providerUsed || provider)}
                  {resultMeta && resultMeta.durationSec > 0
                    ? ` · Durata ${formatDurationSeconds(resultMeta.durationSec)}`
                    : ''}
                  {resultMeta && resultMeta.chunksCount > 1
                    ? ` · ${resultMeta.chunksCount} blocchi`
                    : ''}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                    onClick={() => {
                      setResultMarkdown(null);
                      setResultMeta(null);
                    }}
                  >
                    Nuovo file
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                    onClick={handleCopyResult}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? 'Copiato' : 'Copia'}
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                    onClick={handleRunTranscribe}
                  >
                    <RefreshCw size={11} />
                    Rigenera
                  </button>
                </div>
              </div>

              <div
                className="ai-result-preview ProseMirror transcribe-result-preview"
                dangerouslySetInnerHTML={{ __html: resultHtml }}
              />

              <div className="transcribe-result-footer">
                <button
                  type="button"
                  className="pill-btn"
                  onClick={requestClose}
                >
                  Chiudi
                </button>
                <button
                  type="button"
                  className="pill-btn primary"
                  disabled={!canInsert}
                  onClick={handleInsertIntoNote}
                >
                  <Check size={13} />
                  Inserisci nella nota
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Source mode switch: File vs Microphone */}
              <div className="transcribe-source-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputTab === 'file'}
                  className={`transcribe-source-tab ${inputTab === 'file' ? 'active' : ''}`}
                  disabled={loading || isRecording}
                  onClick={() => {
                    setInputTab('file');
                    setError(null);
                  }}
                >
                  <Upload size={13} />
                  Carica file video / audio
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputTab === 'mic'}
                  className={`transcribe-source-tab ${inputTab === 'mic' ? 'active' : ''}`}
                  disabled={loading}
                  onClick={() => {
                    setInputTab('mic');
                    setError(null);
                  }}
                >
                  <Mic size={13} />
                  Registra dal microfono
                </button>
              </div>

              {inputTab === 'file' ? (
                <div
                  className={`transcribe-dropzone ${dragActive ? 'drag-active' : ''} ${
                    selectedFile ? 'has-file' : ''
                  }`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!loading) setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (loading) return;
                    const file = e.dataTransfer.files?.[0];
                    handleSelectFile(file);
                  }}
                  onClick={() => {
                    if (!loading) fileInputRef.current?.click();
                  }}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_MEDIA}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      handleSelectFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />

                  {selectedFile ? (
                    <div className="transcribe-selected-file">
                      <span className="transcribe-selected-icon">
                        {isVideoSelected ? <Film size={18} /> : <FileAudio size={18} />}
                      </span>
                      <div className="transcribe-selected-info">
                        <div className="transcribe-selected-name" title={selectedFile.name}>
                          {selectedFile.name}
                        </div>
                        <div className="transcribe-selected-meta">
                          {isVideoSelected ? 'Video' : 'Audio'} · {formatFileSize(selectedFile.size)}
                          {' · '}Estrazione automatica solo traccia audio
                        </div>
                      </div>
                      {!loading && (
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ height: 28, fontSize: 11.5 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            fileInputRef.current?.click();
                          }}
                        >
                          Cambia
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="transcribe-drop-empty">
                      <Upload size={22} style={{ color: 'var(--accent)' }} />
                      <div className="transcribe-drop-title">
                        Trascina qui un video o un audio, oppure clicca per sceglierlo
                      </div>
                      <div className="transcribe-drop-hint">
                        MP4, MOV, WebM, MKV, MP3, M4A, WAV, OGG · I file lunghi vengono divisi in
                        automatico
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="transcribe-mic-box">
                  {isRecording ? (
                    <>
                      <div className="transcribe-rec-indicator">
                        <span className="transcribe-rec-dot" />
                        <span>Registrazione in corso · {formatDurationSeconds(recordingSec)}</span>
                      </div>
                      <button
                        type="button"
                        className="pill-btn transcribe-stop-btn"
                        onClick={stopMicRecording}
                      >
                        <Square size={12} fill="currentColor" />
                        Ferma registrazione
                      </button>
                    </>
                  ) : (
                    <>
                      {selectedFile && selectedFileFromMic ? (
                        <div className="transcribe-selected-file" style={{ width: '100%' }}>
                          <span className="transcribe-selected-icon">
                            <Mic size={17} />
                          </span>
                          <div className="transcribe-selected-info">
                            <div className="transcribe-selected-name">{selectedFile.name}</div>
                            <div className="transcribe-selected-meta">
                              Durata {formatDurationSeconds(recordingSec)} ·{' '}
                              {formatFileSize(selectedFile.size)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ height: 28, fontSize: 11.5 }}
                            disabled={loading}
                            onClick={startMicRecording}
                          >
                            <Mic size={12} />
                            Registra di nuovo
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="transcribe-drop-title">
                            Registra una nota vocale o una riunione dal microfono
                          </div>
                          <div className="transcribe-drop-hint">
                            Al termine potrai trascriverla subito e inserirla nella nota.
                          </div>
                          <button
                            type="button"
                            className="pill-btn primary"
                            style={{ marginTop: 4 }}
                            disabled={loading}
                            onClick={startMicRecording}
                          >
                            <Mic size={13} />
                            Avvia registrazione
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Language selector */}
              <div className="transcribe-option-group">
                <span className="transcribe-field-label">Lingua parlato</span>
                <div className="transcribe-chip-row">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'it', label: 'Italiano' },
                      { id: 'en', label: 'Inglese' },
                    ] as Array<{ id: TranscriptionLanguage; label: string }>
                  ).map((lang) => (
                    <button
                      key={lang.id}
                      type="button"
                      className={`transcribe-chip ${language === lang.id ? 'active' : ''}`}
                      disabled={loading}
                      onClick={() => setLanguage(lang.id)}
                    >
                      {lang.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Progress bar */}
              {loading && (
                <div className="transcribe-progress-box">
                  <div className="transcribe-progress-head">
                    <span className="transcribe-progress-label">
                      <RefreshCw size={13} className="spin" />
                      {progressStage || 'Trascrizione in corso...'}
                    </span>
                    <span className="transcribe-progress-pct">{progressPct}%</span>
                  </div>
                  <div className="transcribe-progress-track">
                    <div
                      className="transcribe-progress-fill"
                      style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Footer actions */}
              <div className="transcribe-result-footer">
                {loading ? (
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={handleCancelTranscribe}
                  >
                    Annulla
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={isRecording}
                    onClick={onClose}
                  >
                    Chiudi
                  </button>
                )}

                <button
                  type="button"
                  className="pill-btn primary"
                  disabled={!selectedFile || !providerReady || loading || isRecording}
                  onClick={handleRunTranscribe}
                >
                  <Sparkles size={13} />
                  {loading ? 'Trascrizione...' : 'Genera trascrizione'}
                </button>
              </div>
            </>
          )}

          {error && (
            <div
              className="error-banner"
              style={{ margin: 0, fontSize: 12, padding: '9px 11px' }}
            >
              {error}
            </div>
          )}
        </div>

        {/* Non-blocking interrupt confirmation overlay — transcription keeps running underneath */}
        {showInterruptConfirm && (
          <div
            className="transcribe-confirm-overlay"
            role="alertdialog"
            aria-modal="true"
            aria-label="Conferma interruzione operazione"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="transcribe-confirm-dialog">
              <h4 className="transcribe-confirm-title">
                {isRecording
                  ? 'Interrompere la registrazione?'
                  : 'Interrompere l’elaborazione in corso?'}
              </h4>
              <p className="transcribe-confirm-desc">
                {isRecording
                  ? 'Se chiudi ora, la registrazione in corso verrà scartata. Nel frattempo la registrazione sta continuando.'
                  : `L’operazione sta continuando in background (${progressPct}%${
                      progressStage ? ` · ${progressStage}` : ''
                    }). Se confermi, l’elaborazione verrà annullata e dovrai riavviarla.`}
              </p>
              <div className="transcribe-confirm-actions">
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setShowInterruptConfirm(false)}
                >
                  Continua
                </button>
                <button
                  type="button"
                  className="pill-btn transcribe-danger-btn"
                  onClick={confirmInterruptAndClose}
                >
                  Interrompi e chiudi
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
