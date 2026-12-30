import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileText,
  HelpCircle,
  Landmark,
  Loader2,
  Pencil,
  PiggyBank,
  Plus,
  RotateCcw,
  Scale,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  applyPdfExtractionToProfile,
  buildExtraIncomeCuExtractionPrompt,
  buildFinanzeAuditPrompt,
  buildFinanzeCalculationPrompt,
  buildFinanzePdfExtractionPrompt,
  computeInputSummary,
  createDefaultYearProfile,
  createEmptyExtraIncomeItem,
  createSimulationInProfile,
  deleteSimulationFromProfile,
  deleteYearFromWorkbook,
  EXTRA_INCOME_CATEGORY_LABELS,
  FINANZE_MONTH_NAMES,
  FINANZE_MONTH_SHORT,
  formatEuro,
  formatPercent,
  formatSignedEuro,
  parseExtraIncomeCuExtractionResponse,
  parseFinanzeAiResponse,
  parseFinanzePdfExtractionResponse,
  parseItalianNumber,
  renameSimulationInProfile,
  selectSimulationInProfile,
  sumExtraIncomes,
  syncActiveSimulationInProfile,
  type ContributionMode,
  type EmploymentInputMode,
  type ExtraIncomeAmountKind,
  type ExtraIncomeCategory,
  type ExtraIncomeEntryMode,
  type ExtraIncomeItem,
  type FinanzeAiAuditMessage,
  type FinanzeAuditPreset,
  type FinanzeTotalSection,
  type FinanzeWorkbookData,
  type FinanzeYearProfile,
  type RiscattoLaureaTipo,
} from '../utils/finanzeEngine';
import { downloadFinanzeXlsx } from '../utils/finanzeXlsxExport';
import {
  cloneFinanzePayslipPdfs,
  deleteFinanzePayslipPdfs,
  deleteFinanzeYearPayslipPdfs,
  FINANZE_PDF_TTL_MS,
  loadFinanzePayslipPdfs,
  purgeExpiredFinanzePayslipPdfs,
  saveFinanzePayslipPdfs,
} from '../utils/finanzePdfStorage';
import { extractTextFromPdfFiles, fileToBase64 } from '../utils/pdfTextExtractor';
import { AI_CONFIG_UPDATED_EVENT } from '../services/aiPreferences';
import {
  canSendNativePdfAttachments,
  fetchWorkerAiStatus,
  getActiveModelName,
  getProviderDisplayName,
  isAiProviderReady,
  loadAiConfig,
  runAiPrompt,
  saveAiConfig,
  type AiConfig,
  type AiInlineAttachment,
  type AiProvider,
  type WorkerAiStatus,
} from '../services/aiService';
import { AiModelPickerPill } from './AiModelPickerPill';
import { useAiModels } from './useAiModels';

interface FinanzeViewProps {
  data: FinanzeWorkbookData;
  onChangeData: (next: FinanzeWorkbookData) => void;
  onNotify?: (message: string) => void;
}

/** Input numerico con supporto virgola/punto italiano, sincronizzato con il valore esterno. */
const NumericInput: React.FC<{
  value: number;
  suffix?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  compact?: boolean;
  ariaLabel: string;
  placeholder?: string;
  onCommit: (next: number) => void;
}> = ({
  value,
  suffix,
  min = 0,
  max,
  integer = false,
  compact = false,
  ariaLabel,
  placeholder = '0',
  onCommit,
}) => {
  const formatDraft = (n: number) => {
    if (!Number.isFinite(n)) return '0';
    const clean = integer ? Math.round(n) : +n.toFixed(4);
    return String(clean).replace('.', ',');
  };

  const [draft, setDraft] = useState<string>(() => formatDraft(value));
  const [focused, setFocused] = useState(false);

  const displayed = focused ? draft : formatDraft(value);

  const commit = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      onCommit(Math.max(min, 0));
      return;
    }
    const parsed = parseItalianNumber(trimmed);
    if (!Number.isFinite(parsed)) return;
    let clamped = integer ? Math.round(parsed) : parsed;
    if (clamped < min) clamped = min;
    if (max !== undefined && clamped > max) clamped = max;
    onCommit(clamped);
  };

  return (
    <span className={`finanze-num-input-wrap ${compact ? 'compact' : ''}`}>
      <input
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        className="finanze-num-input"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={displayed}
        onFocus={(e) => {
          setFocused(true);
          setDraft(formatDraft(value));
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => {
          commit(draft);
          setFocused(false);
        }}
      />
      {suffix && <span className="finanze-num-suffix">{suffix}</span>}
    </span>
  );
};

/** Rendering Markdown sicuro (senza dangerouslySetInnerHTML) per le risposte dell'assistente AI. */
const SimpleMarkdownBlock: React.FC<{ text: string }> = ({ text }) => {
  const renderInline = (line: string): React.ReactNode[] => {
    const parts: React.ReactNode[] = [];
    const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let key = 0;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(line.slice(lastIndex, match.index));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      parts.push(line.slice(lastIndex));
    }
    return parts;
  };

  const lines = text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let bKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={bKey++} className="finanze-md-list">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*•]\s+/, ''));
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      listItems.push(line.replace(/^\d+\.\s+/, ''));
      continue;
    }
    flushList();
    if (line.startsWith('### ')) {
      blocks.push(<h5 key={bKey++} className="finanze-md-h">{renderInline(line.slice(4))}</h5>);
    } else if (line.startsWith('## ')) {
      blocks.push(<h4 key={bKey++} className="finanze-md-h">{renderInline(line.slice(3))}</h4>);
    } else if (line.startsWith('# ')) {
      blocks.push(<h4 key={bKey++} className="finanze-md-h">{renderInline(line.slice(2))}</h4>);
    } else {
      blocks.push(<p key={bKey++} className="finanze-md-p">{renderInline(line)}</p>);
    }
  }
  flushList();

  return <div className="finanze-md-body">{blocks}</div>;
};

/** Card con il dettaglio trasparente del calcolo di un totale (voci + valori + formula). */
const TotalBreakdownCard: React.FC<{
  section: FinanzeTotalSection;
  stepLabel: string;
  accent?: boolean;
}> = ({ section, stepLabel, accent = false }) => {
  return (
    <div className={`finanze-breakdown-card ${accent ? 'accent' : ''}`}>
      <div className="finanze-breakdown-head">
        <div className="finanze-breakdown-title">
          <span className="finanze-step-badge">{stepLabel}</span>
          <div>
            <h4>{section.titolo}</h4>
            {section.formulaTestuale && (
              <p className="finanze-formula-line">{section.formulaTestuale}</p>
            )}
          </div>
        </div>
        <div className="finanze-breakdown-total">{formatEuro(section.totale)}</div>
      </div>

      {section.voci.length > 0 && (
        <div className="finanze-breakdown-rows">
          {section.voci.map((voce, idx) => (
            <div
              key={idx}
              className={`finanze-breakdown-row sign-${voce.segno === '-' ? 'minus' : voce.segno === '=' ? 'eq' : voce.segno === 'info' ? 'info' : 'plus'}`}
            >
              <span className="finanze-sign-chip" aria-hidden="true">
                {voce.segno === '-' ? '−' : voce.segno === 'info' ? 'i' : voce.segno}
              </span>
              <div className="finanze-breakdown-row-info">
                <span className="finanze-breakdown-row-name">{voce.nome}</span>
                {voce.dettaglio && (
                  <span className="finanze-breakdown-row-detail">{voce.dettaglio}</span>
                )}
              </div>
              <span className="finanze-breakdown-row-val">
                {voce.segno === '-' ? '−' : ''}
                {formatEuro(Math.abs(voce.valore))}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const FinanzeView: React.FC<FinanzeViewProps> = ({ data, onChangeData, onNotify }) => {
  const [aiConfig, setAiConfig] = useState<AiConfig>(() => loadAiConfig());
  const [workerStatus, setWorkerStatus] = useState<WorkerAiStatus>({ groq: false, gemini: false });
  const [showManualInps, setShowManualInps] = useState(false);
  const [showExtraAdvanced, setShowExtraAdvanced] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [customPromptOverride, setCustomPromptOverride] = useState<string | null>(null);
  const [addingYear, setAddingYear] = useState(false);
  const [newYearDraft, setNewYearDraft] = useState<string>(() => String(data.activeYear + 1));
  const [confirmDeleteYear, setConfirmDeleteYear] = useState<number | null>(null);

  // Stato multi-simulazione per anno
  const [addingSim, setAddingSim] = useState(false);
  const [newSimName, setNewSimName] = useState('');
  const [newSimMode, setNewSimMode] = useState<'clone' | 'empty'>('clone');
  const [renamingSimId, setRenamingSimId] = useState<string | null>(null);
  const [renameSimDraft, setRenameSimDraft] = useState('');
  const [confirmDeleteSimId, setConfirmDeleteSimId] = useState<string | null>(null);

  const [quickRalValue, setQuickRalValue] = useState<number>(() => {
    const cur = data.years[String(data.activeYear)];
    return cur?.ralMensili?.[0] ?? 36000;
  });
  const [confirmReset, setConfirmReset] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [genProgressText, setGenProgressText] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  const [auditQuestion, setAuditQuestion] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Stato Passaggio 1 AI: lettura cedolini PDF (conservati localmente max 1 ora)
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [pdfExpiresAt, setPdfExpiresAt] = useState<number | null>(null);
  const [, setPdfClockTick] = useState(0);
  const [pdfDragging, setPdfDragging] = useState(false);
  const [pdfExtracting, setPdfExtracting] = useState(false);
  const [pdfProgressText, setPdfProgressText] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Stato lettura CU / ricevuta PDF per singola voce di "Altri redditi"
  const [extraCuFiles, setExtraCuFiles] = useState<Record<string, File | null>>({});
  const [extraCuExtractingId, setExtraCuExtractingId] = useState<string | null>(null);
  const [extraCuErrors, setExtraCuErrors] = useState<Record<string, string | null>>({});

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const generateBarRef = useRef<HTMLElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const genRequestIdRef = useRef(0);

  useEffect(() => {
    const refresh = () => setAiConfig(loadAiConfig());
    window.addEventListener(AI_CONFIG_UPDATED_EVENT, refresh);
    void fetchWorkerAiStatus().then(setWorkerStatus);
    void purgeExpiredFinanzePayslipPdfs();
    return () => window.removeEventListener(AI_CONFIG_UPDATED_EVENT, refresh);
  }, []);

  const availableYears = useMemo(
    () =>
      Object.keys(data.years)
        .map(Number)
        .filter((y) => Number.isFinite(y))
        .sort((a, b) => b - a),
    [data.years]
  );

  const activeProfile: FinanzeYearProfile = useMemo(() => {
    return data.years[String(data.activeYear)] ?? createDefaultYearProfile(data.activeYear);
  }, [data.years, data.activeYear]);

  const activeSimulations = useMemo(
    () =>
      Array.isArray(activeProfile.simulations) && activeProfile.simulations.length > 0
        ? activeProfile.simulations
        : [
            {
              id: activeProfile.activeSimulationId || 'sim_default',
              name: 'Simulazione 1',
              updatedAt: activeProfile.lastCalculation?.generatedAt ?? '',
              snapshot: activeProfile,
            },
          ],
    [activeProfile]
  );

  const activeSimulation = useMemo(
    () =>
      activeSimulations.find((s) => s.id === activeProfile.activeSimulationId) ??
      activeSimulations[0],
    [activeSimulations, activeProfile.activeSimulationId]
  );

  useEffect(() => {
    let cancelled = false;
    setQuickRalValue(activeProfile.ralMensili[0] ?? 36000);
    setGenError(null);
    setAuditError(null);
    setPdfError(null);
    setPdfFiles([]);
    setPdfExpiresAt(null);
    setExtraCuFiles({});
    setExtraCuErrors({});
    setCustomPromptOverride(null);
    setConfirmDeleteYear(null);
    setConfirmDeleteSimId(null);
    setRenamingSimId(null);
    setAddingSim(false);
    setConfirmReset(false);
    void loadFinanzePayslipPdfs(activeProfile.anno, activeProfile.activeSimulationId).then(
      (loaded) => {
        if (cancelled) return;
        if (loaded.files.length > 0) {
          setPdfFiles(loaded.files);
          setPdfExpiresAt(loaded.expiresAt);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [activeProfile.anno, activeProfile.activeSimulationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cancellazione automatica dei PDF locali dopo 1 ora (timer + controllo al rientro sulla scheda)
  useEffect(() => {
    if (pdfFiles.length === 0 || pdfExpiresAt === null) return;
    const expireNow = () => {
      setPdfFiles([]);
      setPdfExpiresAt(null);
      void purgeExpiredFinanzePayslipPdfs();
      onNotify?.('PDF cedolini rimossi automaticamente dal browser dopo 1 ora.');
    };
    const remaining = pdfExpiresAt - Date.now();
    if (remaining <= 0) {
      expireNow();
      return;
    }
    const timeoutId = window.setTimeout(expireNow, remaining);
    const intervalId = window.setInterval(() => {
      if (Date.now() >= pdfExpiresAt) {
        expireNow();
      } else {
        setPdfClockTick((t) => t + 1);
      }
    }, 60_000);
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() >= pdfExpiresAt) {
          expireNow();
        } else {
          setPdfClockTick((t) => t + 1);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [pdfExpiresAt, pdfFiles.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const inputSummary = useMemo(() => computeInputSummary(activeProfile), [activeProfile]);

  const { effective, groqModels, geminiModels, loadingGroqModels, loadingGeminiModels } =
    useAiModels(aiConfig, workerStatus, true);

  const activeProvider: AiProvider = effective.provider;
  const activeModelOptions = activeProvider === 'groq' ? groqModels : geminiModels;
  const activeModelValue = getActiveModelName(effective, activeProvider);
  const activeModelLoading = activeProvider === 'groq' ? loadingGroqModels : loadingGeminiModels;
  const aiReady = isAiProviderReady(effective, activeProvider, workerStatus);
  const canUseNativePdf = canSendNativePdfAttachments({
    config: effective,
    provider: activeProvider,
    model: activeModelValue,
    workerStatus,
  });

  const isPdfMode = activeProfile.employmentInputMode === 'pdf';
  const pdfData = activeProfile.pdfEmploymentData;
  const canGenerate = !isPdfMode || pdfFiles.length > 0 || Boolean(pdfData);

  const updateActiveProfile = (updater: (prev: FinanzeYearProfile) => FinanzeYearProfile) => {
    const nextProfile = syncActiveSimulationInProfile(updater(activeProfile));
    const nextData: FinanzeWorkbookData = {
      ...data,
      years: {
        ...data.years,
        [String(activeProfile.anno)]: nextProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
  };

  const handleSetEmploymentMode = (mode: EmploymentInputMode) => {
    if (activeProfile.employmentInputMode === mode) return;
    setPdfError(null);
    setGenError(null);
    updateActiveProfile((prev) => ({
      ...prev,
      employmentInputMode: mode,
    }));
  };

  const handleSelectYear = (year: number) => {
    if (!data.years[String(year)]) return;
    setConfirmDeleteYear(null);
    onChangeData({
      ...data,
      activeYear: year,
    });
  };

  const handleDeleteYear = (year: number) => {
    if (availableYears.length <= 1) {
      onNotify?.('Deve rimanere almeno un anno attivo.');
      return;
    }
    void deleteFinanzeYearPayslipPdfs(year);
    const nextData = deleteYearFromWorkbook(data, year);
    dataRef.current = nextData;
    onChangeData(nextData);
    setConfirmDeleteYear(null);
    onNotify?.(`Anno ${year} eliminato.`);
  };

  const handleCreateYear = () => {
    const parsed = Math.round(Number(newYearDraft));
    if (!Number.isFinite(parsed) || parsed < 2000 || parsed > 2100) {
      onNotify?.('Inserisci un anno valido (es. 2027).');
      return;
    }
    const key = String(parsed);
    if (data.years[key]) {
      onChangeData({ ...data, activeYear: parsed });
      setAddingYear(false);
      return;
    }
    const baseNext = createDefaultYearProfile(parsed);
    const cloned: FinanzeYearProfile = syncActiveSimulationInProfile({
      ...baseNext,
      employmentInputMode: activeProfile.employmentInputMode,
      ralMensili: [...activeProfile.ralMensili],
      fondoPensioneDipendente: { ...activeProfile.fondoPensioneDipendente },
      fondoPensioneAzienda: { ...activeProfile.fondoPensioneAzienda },
      aliquotaInpsDipendente: activeProfile.aliquotaInpsDipendente,
      primaOccupazionePost2007: activeProfile.primaOccupazionePost2007,
      addizionaleRegionalePct: activeProfile.addizionaleRegionalePct,
      addizionaleComunalePct: activeProfile.addizionaleComunalePct,
      noteAggiuntive: activeProfile.noteAggiuntive,
    });
    const nextData: FinanzeWorkbookData = {
      ...data,
      activeYear: parsed,
      years: {
        ...data.years,
        [key]: cloned,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
    setAddingYear(false);
    setNewYearDraft(String(parsed + 1));
    onNotify?.(`Anno ${parsed} creato (precompilato dai tuoi dati base).`);
  };

  const handleSelectSimulation = (simId: string) => {
    if (simId === activeProfile.activeSimulationId) return;
    setConfirmDeleteSimId(null);
    setRenamingSimId(null);
    const nextProfile = selectSimulationInProfile(activeProfile, simId);
    const nextData: FinanzeWorkbookData = {
      ...data,
      years: {
        ...data.years,
        [String(activeProfile.anno)]: nextProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
  };

  const handleCreateSimulation = async () => {
    const sourceSimId = activeProfile.activeSimulationId;
    const modeToUse = newSimMode;
    const nextProfile = createSimulationInProfile(activeProfile, {
      name: newSimName,
      mode: modeToUse,
    });
    const createdSim = nextProfile.simulations.find(
      (s) => s.id === nextProfile.activeSimulationId
    );
    if (modeToUse === 'clone' && createdSim) {
      if (pdfFiles.length > 0) {
        await saveFinanzePayslipPdfs(
          activeProfile.anno,
          createdSim.id,
          pdfFiles,
          pdfExpiresAt ?? undefined
        );
      } else {
        await cloneFinanzePayslipPdfs(activeProfile.anno, sourceSimId, activeProfile.anno, createdSim.id);
      }
    }
    const nextData: FinanzeWorkbookData = {
      ...data,
      years: {
        ...data.years,
        [String(activeProfile.anno)]: nextProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
    setAddingSim(false);
    setNewSimName('');
    setNewSimMode('clone');
    onNotify?.(
      `Simulazione «${createdSim?.name ?? 'Nuova'}» creata per il ${activeProfile.anno}.`
    );
  };

  const handleConfirmRenameSimulation = () => {
    if (!renamingSimId) return;
    const trimmed = renameSimDraft.trim();
    if (!trimmed) {
      setRenamingSimId(null);
      return;
    }
    const nextProfile = renameSimulationInProfile(activeProfile, renamingSimId, trimmed);
    const nextData: FinanzeWorkbookData = {
      ...data,
      years: {
        ...data.years,
        [String(activeProfile.anno)]: nextProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
    setRenamingSimId(null);
    onNotify?.(`Simulazione rinominata in «${trimmed}».`);
  };

  const handleDeleteSimulation = (simId: string) => {
    if (activeSimulations.length <= 1) {
      onNotify?.('Ogni anno deve avere almeno una simulazione.');
      return;
    }
    void deleteFinanzePayslipPdfs(activeProfile.anno, simId);
    const targetName = activeSimulations.find((s) => s.id === simId)?.name ?? 'Simulazione';
    const nextProfile = deleteSimulationFromProfile(activeProfile, simId);
    const nextData: FinanzeWorkbookData = {
      ...data,
      years: {
        ...data.years,
        [String(activeProfile.anno)]: nextProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
    setConfirmDeleteSimId(null);
    onNotify?.(`Simulazione «${targetName}» eliminata.`);
  };

  const handleSwitchProvider = (provider: AiProvider) => {
    const nextCfg: AiConfig = { ...aiConfig, provider };
    saveAiConfig(nextCfg);
    setAiConfig(nextCfg);
  };

  const handleSelectModel = (model: string) => {
    const nextCfg: AiConfig =
      activeProvider === 'groq'
        ? { ...aiConfig, groqModel: model }
        : { ...aiConfig, geminiModel: model };
    saveAiConfig(nextCfg);
    setAiConfig(nextCfg);
  };

  const handleApplyQuickRal = () => {
    updateActiveProfile((prev) => ({
      ...prev,
      ralMensili: Array.from({ length: 12 }, () => quickRalValue),
    }));
    onNotify?.(`RAL ${formatEuro(quickRalValue)} applicata a tutti i 12 mesi.`);
  };

  const handlePropagateMonthRal = (startIndex: number) => {
    const val = activeProfile.ralMensili[startIndex] ?? 0;
    updateActiveProfile((prev) => ({
      ...prev,
      ralMensili: prev.ralMensili.map((cur, idx) => (idx >= startIndex ? val : cur)),
    }));
    onNotify?.(
      `RAL ${formatEuro(val)} applicata da ${FINANZE_MONTH_NAMES[startIndex]} a Dicembre.`
    );
  };

  const handleSetMonthRal = (monthIdx: number, nextVal: number) => {
    updateActiveProfile((prev) => {
      const nextMonths = [...prev.ralMensili];
      nextMonths[monthIdx] = nextVal;
      return { ...prev, ralMensili: nextMonths };
    });
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const handleAddPdfFiles = (incoming: FileList | File[] | null) => {
    if (!incoming || incoming.length === 0) return;
    const list = Array.from(incoming).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (list.length === 0) {
      setPdfError('Seleziona uno o più file in formato PDF (.pdf).');
      return;
    }
    setPdfError(null);
    const nextExpiresAt = Date.now() + FINANZE_PDF_TTL_MS;
    setPdfExpiresAt(nextExpiresAt);
    setPdfFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const merged = [...prev];
      for (const f of list) {
        const key = `${f.name}:${f.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(f);
        }
      }
      void saveFinanzePayslipPdfs(
        activeProfile.anno,
        activeProfile.activeSimulationId,
        merged,
        nextExpiresAt
      );
      return merged;
    });
  };

  const handleRemovePdfFile = (index: number) => {
    setPdfFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) {
        setPdfExpiresAt(null);
      }
      void saveFinanzePayslipPdfs(
        activeProfile.anno,
        activeProfile.activeSimulationId,
        next,
        pdfExpiresAt ?? undefined
      );
      return next;
    });
  };

  const handleExtractFromPdfs = async () => {
    if (pdfFiles.length === 0) return;
    setPdfError(null);
    setPdfExtracting(true);
    setPdfProgressText('Preparazione dei PDF in corso…');
    try {
      const MAX_NATIVE_PDF_BYTES = 14 * 1024 * 1024;
      const totalBytes = pdfFiles.reduce((sum, f) => sum + f.size, 0);
      const sendNativeDirectly =
        canUseNativePdf && totalBytes <= MAX_NATIVE_PDF_BYTES && pdfFiles.length <= 15;

      let attachments: AiInlineAttachment[] | undefined;
      let extractedPdfText = '';
      let progressContextLabel = `${pdfFiles.length} PDF nativi`;

      if (sendNativeDirectly) {
        setPdfProgressText(
          `Preparazione invio diretto di ${pdfFiles.length} PDF a ${getProviderDisplayName(activeProvider)}…`
        );
        attachments = await Promise.all(
          pdfFiles.map(async (file) => ({
            mimeType: 'application/pdf',
            dataBase64: await fileToBase64(file),
          }))
        );
      } else {
        const bundle = await extractTextFromPdfFiles(pdfFiles, (info) => {
          setPdfProgressText(
            `Lettura PDF ${info.fileIndex + 1}/${info.totalFiles} · ${info.fileName} (pag. ${info.page}/${info.pages})…`
          );
        });
        extractedPdfText = bundle.combinedText;
        progressContextLabel = `${bundle.totalPages} pag.`;

        if (bundle.appearsScanned) {
          if (activeProvider !== 'gemini') {
            throw new Error(
              'I PDF caricati sembrano scansioni immagine senza testo selezionabile. Passa al motore Gemini per inviare i PDF direttamente al modello.'
            );
          }
          if (activeModelValue.toLowerCase().startsWith('gemma-')) {
            throw new Error(
              'I modelli Gemma non supportano PDF nativi/scansionati. Seleziona un modello Gemini (es. gemini-2.5-flash).'
            );
          }
          if (totalBytes > MAX_NATIVE_PDF_BYTES || pdfFiles.length > 15) {
            throw new Error(
              'I PDF scansionati superano il limite di 14 MB (o 15 file) per una singola chiamata. Riduci la dimensione o carica il PDF digitale originale.'
            );
          }
          throw new Error(
            'Il Worker condiviso non è ancora aggiornato per gli allegati PDF nativi. Aggiorna cloudflare-worker/worker.js su Cloudflare oppure inserisci una Gemini API Key nelle Impostazioni → AI.'
          );
        }
      }

      const { systemPrompt, userMessage } = buildFinanzePdfExtractionPrompt({
        extractedPdfText,
        fileNames: pdfFiles.map((f) => f.name),
        currentYear: activeProfile.anno,
        hasBinaryAttachments: Boolean(attachments && attachments.length > 0),
      });

      setPdfProgressText(
        `Analisi AI dei cedolini (${progressContextLabel}) con ${getProviderDisplayName(activeProvider)}…`
      );
      const rawResponse = await runAiPrompt({
        config: effective,
        providerOverride: activeProvider,
        modelOverride: activeModelValue,
        systemPrompt,
        userMessage,
        temperature: 0.1,
        ...(attachments ? { attachments } : {}),
      });

      const extraction = parseFinanzePdfExtractionResponse(rawResponse, {
        provider: getProviderDisplayName(activeProvider),
        model: activeModelValue,
        fileNames: pdfFiles.map((f) => f.name),
      });

      const targetYear = extraction.anno ?? activeProfile.anno;
      const targetKey = String(targetYear);
      const baseTarget =
        data.years[targetKey] ?? createDefaultYearProfile(targetYear);
      const updatedProfile = applyPdfExtractionToProfile(baseTarget, extraction);

      // Conserva i PDF originali (con scadenza 1 ora) anche sull'anno/simulazione di destinazione così il Passaggio 2 li rilegge direttamente
      await saveFinanzePayslipPdfs(
        targetYear,
        updatedProfile.activeSimulationId,
        pdfFiles,
        pdfExpiresAt ?? undefined
      );

      onChangeData({
        ...data,
        activeYear: targetYear,
        years: {
          ...data.years,
          [targetKey]: updatedProfile,
        },
      });
      onNotify?.(
        `Dati lavoro dipendente estratti dai cedolini per il ${targetYear}. Al Passaggio 2 l'AI rileggerà direttamente i PDF originali (cancellati in automatico dal browser dopo 1 ora).`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Errore durante la lettura dei cedolini PDF con l’AI.';
      setPdfError(msg);
    } finally {
      setPdfExtracting(false);
      setPdfProgressText(null);
    }
  };

  const handleClearPdfData = () => {
    setPdfFiles([]);
    setPdfExpiresAt(null);
    setPdfError(null);
    void deleteFinanzePayslipPdfs(activeProfile.anno, activeProfile.activeSimulationId);
    updateActiveProfile((prev) => ({
      ...prev,
      pdfEmploymentData: null,
    }));
    onNotify?.('PDF e dati estratti rimossi.');
  };

  const updateExtraIncomeItems = (updater: (prev: ExtraIncomeItem[]) => ExtraIncomeItem[]) => {
    const yearKey = String(activeProfile.anno);
    const latestData = dataRef.current;
    const latestProfile = latestData.years[yearKey] ?? activeProfile;
    const nextItems = updater(latestProfile.altriRedditiItems ?? []);
    const nextYearProfile = syncActiveSimulationInProfile({
      ...latestProfile,
      altriRedditiItems: nextItems,
      altriRedditiImponibiliIrpef: sumExtraIncomes(nextItems),
    });
    const nextData: FinanzeWorkbookData = {
      ...latestData,
      years: {
        ...latestData.years,
        [yearKey]: nextYearProfile,
      },
    };
    dataRef.current = nextData;
    onChangeData(nextData);
  };

  const handleAddExtraIncome = (initialMode: ExtraIncomeEntryMode = 'manual') => {
    const item = createEmptyExtraIncomeItem(initialMode);
    updateExtraIncomeItems((prev) => [...prev, item]);
  };

  const handleUpdateExtraIncomeItem = (
    id: string,
    patch: Partial<ExtraIncomeItem>
  ) => {
    updateExtraIncomeItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, ...patch } : it))
    );
  };

  const handleRemoveExtraIncome = (id: string) => {
    setExtraCuFiles((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setExtraCuErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    updateExtraIncomeItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleSelectExtraCuFile = (itemId: string, file: File | null) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setExtraCuErrors((prev) => ({ ...prev, [itemId]: 'Seleziona un file PDF valido (es. CU o ricevuta).' }));
      return;
    }
    setExtraCuErrors((prev) => ({ ...prev, [itemId]: null }));
    setExtraCuFiles((prev) => ({ ...prev, [itemId]: file }));
  };

  const handleExtractExtraIncomeCu = async (itemId: string) => {
    const file = extraCuFiles[itemId];
    if (!file) {
      setExtraCuErrors((prev) => ({ ...prev, [itemId]: 'Carica prima il PDF della CU o ricevuta.' }));
      return;
    }
    setExtraCuErrors((prev) => ({ ...prev, [itemId]: null }));
    setExtraCuExtractingId(itemId);
    try {
      const MAX_NATIVE_PDF_BYTES = 14 * 1024 * 1024;
      const sendNativeDirectly = canUseNativePdf && file.size <= MAX_NATIVE_PDF_BYTES;
      const attachments: AiInlineAttachment[] = [];
      let extractedPdfText = '';

      if (sendNativeDirectly) {
        const b64 = await fileToBase64(file);
        attachments.push({ mimeType: 'application/pdf', dataBase64: b64 });
      } else {
        const extracted = await extractTextFromPdfFiles([file]);
        extractedPdfText = extracted.combinedText;
        if (extracted.appearsScanned) {
          if (activeProvider !== 'gemini') {
            throw new Error(
              'Questo PDF sembra una scansione senza testo selezionabile. Passa a Gemini per inviare il PDF direttamente al modello oppure usa la configurazione manuale.'
            );
          }
          if (activeModelValue.toLowerCase().startsWith('gemma-')) {
            throw new Error(
              'I modelli Gemma non supportano allegati PDF nativi. Seleziona un modello Gemini (es. gemini-2.5-flash).'
            );
          }
          throw new Error(
            'Il Worker condiviso non è ancora aggiornato per gli allegati PDF nativi (o il file supera 14 MB). Aggiorna cloudflare-worker/worker.js su Cloudflare, inserisci una Gemini API Key oppure usa la configurazione manuale.'
          );
        }
      }

      const { systemPrompt, userMessage } = buildExtraIncomeCuExtractionPrompt({
        extractedPdfText,
        fileName: file.name,
        currentYear: activeProfile.anno,
        hasMultimodalAttachment: attachments.length > 0,
      });

      const rawResponse = await runAiPrompt({
        config: effective,
        providerOverride: activeProvider,
        modelOverride: activeModelValue,
        systemPrompt,
        userMessage,
        temperature: 0.08,
        attachments: attachments.length > 0 ? attachments : undefined,
      });

      const parsed = parseExtraIncomeCuExtractionResponse(rawResponse, file.name);
      handleUpdateExtraIncomeItem(itemId, {
        mode: 'cu_pdf',
        categoria: parsed.categoria,
        descrizione: parsed.descrizione,
        importo: parsed.importo,
        tipoImporto: parsed.tipoImporto,
        ritenutaIrpef: parsed.ritenutaIrpef,
        addizionaliTrattenute: parsed.addizionaliTrattenute,
        giorniDetrazione: parsed.giorniDetrazione,
        cuFileName: file.name,
        cuExtractedAt: new Date().toISOString(),
        cuNote: parsed.cuNote,
      });
      setExtraCuFiles((prev) => ({ ...prev, [itemId]: null }));
      onNotify?.(`CU letta (${file.name}): ${formatEuro(parsed.importo)}.`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Errore durante la lettura della CU PDF con l’AI.';
      setExtraCuErrors((prev) => ({ ...prev, [itemId]: msg }));
    } finally {
      setExtraCuExtractingId(null);
    }
  };

  const handleClearCalculation = () => {
    setGenError(null);
    updateActiveProfile((prev) => ({
      ...prev,
      lastCalculation: null,
    }));
  };

  const handleGenerateCalculation = async () => {
    if (!canGenerate) return;
    const reqId = ++genRequestIdRef.current;
    const yearKey = String(activeProfile.anno);
    const profileSnapshot = activeProfile;
    const activePdfFiles = profileSnapshot.employmentInputMode === 'pdf' ? pdfFiles : [];

    setGenError(null);
    setGenerating(true);
    setGenProgressText(
      activePdfFiles.length > 0
        ? `Preparazione di ${activePdfFiles.length} PDF cedolini…`
        : `Calcolo fiscale ${profileSnapshot.anno} in corso…`
    );

    // Cancella immediatamente l'output precedente così l'utente non vede dati vecchi durante il nuovo calcolo
    if (profileSnapshot.lastCalculation !== null) {
      const baseCur = dataRef.current.years[yearKey] ?? profileSnapshot;
      const nextClearedData: FinanzeWorkbookData = {
        ...dataRef.current,
        years: {
          ...dataRef.current.years,
          [yearKey]: syncActiveSimulationInProfile({
            ...baseCur,
            lastCalculation: null,
          }),
        },
      };
      dataRef.current = nextClearedData;
      onChangeData(nextClearedData);
    }

    try {
      let attachments: AiInlineAttachment[] | undefined;
      let directPayslipPdfText: string | undefined;
      const directPayslipPdfNames =
        activePdfFiles.length > 0 ? activePdfFiles.map((f) => f.name) : undefined;

      if (activePdfFiles.length > 0) {
        const MAX_NATIVE_PDF_BYTES = 14 * 1024 * 1024;
        const totalBytes = activePdfFiles.reduce((sum, f) => sum + f.size, 0);
        const sendNativeDirectly =
          canUseNativePdf && totalBytes <= MAX_NATIVE_PDF_BYTES && activePdfFiles.length <= 15;

        if (sendNativeDirectly) {
          setGenProgressText(
            `Invio diretto di ${activePdfFiles.length} PDF a ${getProviderDisplayName(activeProvider)} per il calcolo…`
          );
          attachments = await Promise.all(
            activePdfFiles.map(async (file) => ({
              mimeType: 'application/pdf',
              dataBase64: await fileToBase64(file),
            }))
          );
        } else {
          const bundle = await extractTextFromPdfFiles(activePdfFiles, (info) => {
            setGenProgressText(
              `Rilettura PDF ${info.fileIndex + 1}/${info.totalFiles} · ${info.fileName} (pag. ${info.page}/${info.pages})…`
            );
          });
          if (bundle.appearsScanned) {
            if (activeProvider !== 'gemini') {
              throw new Error(
                'I PDF caricati sembrano scansioni immagine senza testo selezionabile. Passa al motore Gemini per inviare i PDF direttamente al modello.'
              );
            }
            if (activeModelValue.toLowerCase().startsWith('gemma-')) {
              throw new Error(
                'I modelli Gemma non supportano PDF nativi/scansionati. Seleziona un modello Gemini (es. gemini-2.5-flash).'
              );
            }
            if (totalBytes > MAX_NATIVE_PDF_BYTES || activePdfFiles.length > 15) {
              throw new Error(
                'I PDF scansionati superano il limite di 14 MB (o 15 file) per una singola chiamata. Riduci la dimensione o carica il PDF digitale originale.'
              );
            }
            throw new Error(
              'Il Worker condiviso non è ancora aggiornato per gli allegati PDF nativi. Aggiorna cloudflare-worker/worker.js su Cloudflare oppure inserisci una Gemini API Key nelle Impostazioni → AI.'
            );
          }
          directPayslipPdfText = bundle.combinedText;
        }
      }

      const { systemPrompt, userMessage } = buildFinanzeCalculationPrompt(profileSnapshot, {
        directPayslipPdfNames,
        directPayslipPdfText,
      });

      let effectiveUserMessage =
        customPromptOverride !== null && customPromptOverride.trim()
          ? customPromptOverride
          : userMessage;
      // Se l'utente ha personalizzato il prompt ma siamo in fallback testuale (senza allegati binari),
      // includiamo comunque il testo grezzo dei PDF così il modello legge sempre i cedolini.
      if (
        customPromptOverride !== null &&
        customPromptOverride.trim() &&
        directPayslipPdfText &&
        !attachments &&
        !effectiveUserMessage.includes('CONTENUTO DEI CEDOLINI PDF')
      ) {
        effectiveUserMessage = `${effectiveUserMessage}\n\nCONTENUTO DEI CEDOLINI PDF (${(directPayslipPdfNames ?? []).join(', ')}):\n${directPayslipPdfText}`;
      }

      setGenProgressText(
        attachments && attachments.length > 0
          ? `Calcolo fiscale ${profileSnapshot.anno} da ${attachments.length} PDF nativi in corso…`
          : `Calcolo fiscale ${profileSnapshot.anno} in corso…`
      );

      const rawResponse = await runAiPrompt({
        config: effective,
        providerOverride: activeProvider,
        modelOverride: activeModelValue,
        systemPrompt,
        userMessage: effectiveUserMessage,
        temperature: 0.12,
        ...(attachments ? { attachments } : {}),
      });
      if (genRequestIdRef.current !== reqId) return;
      const parsed = parseFinanzeAiResponse(rawResponse, {
        anno: profileSnapshot.anno,
        provider: getProviderDisplayName(activeProvider),
        model: activeModelValue,
        promptSnapshot: effectiveUserMessage,
      });
      const latestData = dataRef.current;
      const latestProfile = latestData.years[yearKey] ?? profileSnapshot;
      const nextFinalData: FinanzeWorkbookData = {
        ...latestData,
        years: {
          ...latestData.years,
          [yearKey]: syncActiveSimulationInProfile({
            ...latestProfile,
            lastCalculation: parsed,
          }),
        },
      };
      dataRef.current = nextFinalData;
      onChangeData(nextFinalData);
      onNotify?.(
        `Calcolo fiscale ${profileSnapshot.anno} (${activeSimulation?.name ?? 'Simulazione'}) generato con successo.`
      );
      window.setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    } catch (err) {
      if (genRequestIdRef.current !== reqId) return;
      const msg = err instanceof Error ? err.message : 'Errore durante la generazione del calcolo AI.';
      setGenError(msg);
    } finally {
      if (genRequestIdRef.current === reqId) {
        setGenerating(false);
        setGenProgressText(null);
      }
    }
  };

  const handleRunAudit = async (preset?: FinanzeAuditPreset, customQ?: string) => {
    const questionText = preset
      ? preset === 'verifica_regole'
        ? `Verifica tutte le regole fiscali usate per il ${activeProfile.anno}`
        : preset === 'controlla_mancanze'
          ? `Controlla se nel calcolo ${activeProfile.anno} manca qualcosa di importante`
          : `Confronta convenienza Fondo Pensione vs Riscatto Laurea (${activeProfile.anno})`
      : (customQ ?? auditQuestion).trim();

    if (!questionText) return;
    setAuditError(null);
    setAuditLoading(true);
    try {
      const { systemPrompt, userMessage } = buildFinanzeAuditPrompt(
        activeProfile,
        questionText,
        preset
      );
      const answer = await runAiPrompt({
        config: effective,
        providerOverride: activeProvider,
        modelOverride: activeModelValue,
        systemPrompt,
        userMessage,
        temperature: 0.2,
      });
      const newMsg: FinanzeAiAuditMessage = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        question: questionText,
        answer,
        provider: getProviderDisplayName(activeProvider),
        model: activeModelValue,
      };
      updateActiveProfile((prev) => ({
        ...prev,
        auditMessages: [...prev.auditMessages.slice(-14), newMsg],
      }));
      if (!preset) setAuditQuestion('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante la verifica AI.';
      setAuditError(msg);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleResetYear = () => {
    setPdfFiles([]);
    setPdfExpiresAt(null);
    setExtraCuFiles({});
    void deleteFinanzePayslipPdfs(activeProfile.anno, activeProfile.activeSimulationId);
    updateActiveProfile((prev) => {
      const fresh = createDefaultYearProfile(prev.anno);
      return {
        ...fresh,
        activeSimulationId: prev.activeSimulationId,
        simulations: prev.simulations,
      };
    });
    setConfirmReset(false);
    onNotify?.(`Simulazione «${activeSimulation?.name ?? 'corrente'}» ripristinata.`);
  };

  const handleExportExcel = () => {
    try {
      downloadFinanzeXlsx(activeProfile);
      onNotify?.(`File Excel Finanze_${activeProfile.anno}.xlsx scaricato.`);
    } catch (err) {
      onNotify?.(
        `Errore esportazione Excel: ${err instanceof Error ? err.message : 'errore sconosciuto'}`
      );
    }
  };

  const promptPreviewText = useMemo(
    () =>
      buildFinanzeCalculationPrompt(activeProfile, {
        directPayslipPdfNames:
          activeProfile.employmentInputMode === 'pdf' && pdfFiles.length > 0
            ? pdfFiles.map((f) => f.name)
            : undefined,
      }).userMessage,
    [activeProfile, pdfFiles]
  );

  const calc = activeProfile.lastCalculation;
  const hasStructuredCalc = Boolean(calc && !calc.rawMarkdownFallback);

  const fpSaturationPct = useMemo(() => {
    if (!calc || calc.ottimizzazione.plafondFondoPensioneAnno <= 0) return 0;
    return Math.min(
      100,
      (calc.ottimizzazione.versatoFondoPensioneTotale /
        calc.ottimizzazione.plafondFondoPensioneAnno) *
        100
    );
  }, [calc]);

  const renderAiControls = (ariaPrefix: string) => (
    <div className="finanze-ai-controls">
      <span className="finanze-ai-badge">
        <Sparkles size={14} />
        <span>Motore AI</span>
      </span>
      <div className="finanze-segmented-bool compact" role="radiogroup" aria-label={`Provider AI ${ariaPrefix}`}>
        {(['gemini', 'groq'] as AiProvider[]).map((prov) => (
          <button
            key={prov}
            type="button"
            className={`finanze-seg-opt ${activeProvider === prov ? 'active' : ''}`}
            disabled={pdfExtracting || generating}
            onClick={() => handleSwitchProvider(prov)}
          >
            {prov === 'gemini' ? 'Gemini' : 'Groq'}
          </button>
        ))}
      </div>
      <AiModelPickerPill
        value={activeModelValue}
        options={activeModelOptions}
        loading={activeModelLoading}
        disabled={pdfExtracting || generating || auditLoading}
        ariaLabel={`Modello AI ${ariaPrefix}`}
        title="Scegli il modello AI"
        onSelect={handleSelectModel}
      />
      {!aiReady && (
        <button
          type="button"
          className="finanze-inline-chip"
          onClick={() => window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'))}
        >
          <Settings size={12} />
          <span>Configura AI</span>
        </button>
      )}
    </div>
  );

  return (
    <section className="editor-sheet finanze-view" aria-label="Finanze">
      {/* Header Material 3 Expressive */}
      <header className="finanze-header">
        <div className="finanze-header-top">
          <div className="finanze-title-block">
            <div className="finanze-title-row">
              <span className="finanze-title-icon" aria-hidden="true">
                <Landmark size={20} />
              </span>
              <h2>Finanze</h2>
            </div>
            <p className="finanze-subtitle">
              Scegli se caricare i cedolini PDF o inserire manualmente il lavoro dipendente, aggiungi gli altri campi extra e genera il calcolo fiscale con l&apos;AI.
            </p>
          </div>

          <div className="finanze-header-actions">
            {confirmReset ? (
              <div className="finanze-reset-confirm">
                <span>
                  {activeSimulations.length > 1
                    ? `Azzera «${activeSimulation?.name ?? 'simulazione'}»?`
                    : `Azzera ${activeProfile.anno}?`}
                </span>
                <button type="button" className="finanze-pill-btn danger" onClick={handleResetYear}>
                  Conferma
                </button>
                <button
                  type="button"
                  className="finanze-pill-btn tonal"
                  onClick={() => setConfirmReset(false)}
                >
                  Annulla
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="finanze-pill-btn tonal"
                onClick={() => setConfirmReset(true)}
                title={`Ripristina i dati della simulazione attiva (${activeSimulation?.name ?? activeProfile.anno})`}
              >
                <RotateCcw size={14} />
                <span>Ripristina</span>
              </button>
            )}

            <button
              type="button"
              className="finanze-pill-btn primary"
              onClick={handleExportExcel}
              title="Esporta dati, calcoli e regole in Excel (.xlsx)"
            >
              <Download size={15} />
              <span>Esporta Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Barra selezione Anno (multi-anno con eliminazione) */}
        <div className="finanze-year-strip" role="tablist" aria-label="Anno fiscale">
          {availableYears.map((yr) => {
            const isSelected = yr === activeProfile.anno;
            const yearData = data.years[String(yr)];
            const hasCalc = Boolean(
              yearData?.lastCalculation ||
                yearData?.simulations?.some((s) => Boolean(s.snapshot?.lastCalculation))
            );
            const isConfirmingDel = confirmDeleteYear === yr;

            if (isConfirmingDel) {
              return (
                <div key={yr} className="finanze-reset-confirm" role="alert">
                  <span>Elimina {yr}?</span>
                  <button
                    type="button"
                    className="finanze-pill-btn danger"
                    onClick={() => handleDeleteYear(yr)}
                  >
                    Elimina
                  </button>
                  <button
                    type="button"
                    className="finanze-inline-chip subtle"
                    onClick={() => setConfirmDeleteYear(null)}
                  >
                    Annulla
                  </button>
                </div>
              );
            }

            return (
              <div
                key={yr}
                className={`finanze-pill-group ${isSelected ? 'active' : ''}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className="finanze-pill-group-main"
                  onClick={() => handleSelectYear(yr)}
                >
                  <span>Anno {yr}</span>
                  {hasCalc && <CheckCircle2 size={13} aria-label="Calcolo generato" />}
                </button>
                {availableYears.length > 1 && (
                  <button
                    type="button"
                    className="finanze-pill-group-action danger"
                    title={`Elimina anno ${yr}`}
                    aria-label={`Elimina anno ${yr}`}
                    onClick={() => setConfirmDeleteYear(yr)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}

          {addingYear ? (
            <div className="finanze-add-year-inline">
              <input
                type="number"
                min={2000}
                max={2100}
                value={newYearDraft}
                aria-label="Nuovo anno fiscale"
                className="finanze-add-year-input"
                onChange={(e) => setNewYearDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateYear();
                  if (e.key === 'Escape') setAddingYear(false);
                }}
              />
              <button type="button" className="finanze-inline-chip" onClick={handleCreateYear}>
                Aggiungi
              </button>
              <button
                type="button"
                className="finanze-inline-chip subtle"
                onClick={() => setAddingYear(false)}
              >
                Annulla
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="finanze-year-pill add"
              onClick={() => {
                setNewYearDraft(String((availableYears[0] ?? 2026) + 1));
                setAddingYear(true);
              }}
            >
              <Plus size={14} />
              <span>Nuovo anno</span>
            </button>
          )}
        </div>

        {/* Barra Simulazioni salvate per l'anno attivo */}
        <div className="finanze-sim-strip" role="tablist" aria-label={`Simulazioni anno ${activeProfile.anno}`}>
          <span className="finanze-sim-strip-label">Simulazioni {activeProfile.anno}:</span>

          {activeSimulations.map((sim) => {
            const isSimActive = sim.id === activeSimulation?.id;
            const simHasCalc = Boolean(
              isSimActive ? activeProfile.lastCalculation : sim.snapshot?.lastCalculation
            );

            if (confirmDeleteSimId === sim.id) {
              return (
                <div key={sim.id} className="finanze-reset-confirm" role="alert">
                  <span>Elimina «{sim.name}»?</span>
                  <button
                    type="button"
                    className="finanze-pill-btn danger"
                    onClick={() => handleDeleteSimulation(sim.id)}
                  >
                    Elimina
                  </button>
                  <button
                    type="button"
                    className="finanze-inline-chip subtle"
                    onClick={() => setConfirmDeleteSimId(null)}
                  >
                    Annulla
                  </button>
                </div>
              );
            }

            if (renamingSimId === sim.id) {
              return (
                <div key={sim.id} className="finanze-add-year-inline">
                  <input
                    type="text"
                    className="finanze-sim-name-input"
                    aria-label="Rinomina simulazione"
                    value={renameSimDraft}
                    maxLength={60}
                    autoFocus
                    onChange={(e) => setRenameSimDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleConfirmRenameSimulation();
                      if (e.key === 'Escape') setRenamingSimId(null);
                    }}
                  />
                  <button
                    type="button"
                    className="finanze-inline-chip"
                    onClick={handleConfirmRenameSimulation}
                  >
                    Salva
                  </button>
                  <button
                    type="button"
                    className="finanze-inline-chip subtle"
                    onClick={() => setRenamingSimId(null)}
                  >
                    Annulla
                  </button>
                </div>
              );
            }

            return (
              <div
                key={sim.id}
                className={`finanze-pill-group sim ${isSimActive ? 'active' : ''}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSimActive}
                  className="finanze-pill-group-main"
                  onClick={() => handleSelectSimulation(sim.id)}
                  title={
                    simHasCalc
                      ? `${sim.name} — Calcolo salvato`
                      : `${sim.name} — Salvata automaticamente`
                  }
                >
                  <span>{sim.name}</span>
                  {simHasCalc && <CheckCircle2 size={12} aria-label="Calcolo salvato" />}
                </button>
                {isSimActive && (
                  <button
                    type="button"
                    className="finanze-pill-group-action"
                    title={`Rinomina «${sim.name}»`}
                    aria-label={`Rinomina simulazione ${sim.name}`}
                    onClick={() => {
                      setRenameSimDraft(sim.name);
                      setRenamingSimId(sim.id);
                    }}
                  >
                    <Pencil size={11} />
                  </button>
                )}
                {activeSimulations.length > 1 && (
                  <button
                    type="button"
                    className="finanze-pill-group-action danger"
                    title={`Elimina «${sim.name}»`}
                    aria-label={`Elimina simulazione ${sim.name}`}
                    onClick={() => setConfirmDeleteSimId(sim.id)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}

          {addingSim ? (
            <div className="finanze-add-sim-inline">
              <input
                type="text"
                className="finanze-sim-name-input"
                aria-label="Nome nuova simulazione"
                placeholder={`Es. Saturazione FP, Riscatto…`}
                value={newSimName}
                maxLength={60}
                autoFocus
                onChange={(e) => setNewSimName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateSimulation();
                  if (e.key === 'Escape') setAddingSim(false);
                }}
              />
              <div
                className="finanze-segmented-bool compact"
                role="radiogroup"
                aria-label="Origine nuova simulazione"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={newSimMode === 'clone'}
                  className={`finanze-seg-opt ${newSimMode === 'clone' ? 'active' : ''}`}
                  onClick={() => setNewSimMode('clone')}
                >
                  Copia attuale
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={newSimMode === 'empty'}
                  className={`finanze-seg-opt ${newSimMode === 'empty' ? 'active' : ''}`}
                  onClick={() => setNewSimMode('empty')}
                >
                  Vuota
                </button>
              </div>
              <button type="button" className="finanze-inline-chip" onClick={handleCreateSimulation}>
                Crea e salva
              </button>
              <button
                type="button"
                className="finanze-inline-chip subtle"
                onClick={() => {
                  setAddingSim(false);
                  setNewSimName('');
                }}
              >
                Annulla
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="finanze-year-pill add sim"
              onClick={() => {
                setNewSimName(`Simulazione ${activeSimulations.length + 1}`);
                setNewSimMode('clone');
                setAddingSim(true);
              }}
            >
              <Plus size={13} />
              <span>Nuova simulazione</span>
            </button>
          )}
        </div>
      </header>

      <div className="finanze-scroll-body">
        <div className="finanze-sheet-container">
          {/* SEZIONE 1: LAVORO DIPENDENTE (SCELTA TRA CEDOLINI PDF O INSERIMENTO MANUALE) */}
          <section className={`finanze-card ${isPdfMode ? 'finanze-pdf-card' : ''}`} aria-label="Reddito da lavoro dipendente">
            <div className="finanze-card-head">
              <div className="finanze-card-title">
                <span className="finanze-step-badge">1</span>
                <div>
                  <h3>Reddito da lavoro dipendente</h3>
                  <p>
                    {isPdfMode
                      ? 'Carica i cedolini PDF: l’AI estrae direttamente tutti i dati reali del lavoro dipendente (imponibile fiscale, RAL, giorni, INPS, Fondo Pensione e IRPEF trattenuta).'
                      : 'Inserisci manualmente anno, giorni lavorati, RAL mese per mese e versamenti al Fondo Pensione da busta paga.'}
                  </p>
                </div>
              </div>

              {/* Switch Material 3 Expressive: Cedolini PDF vs Manuale */}
              <div className="finanze-mode-switch" role="tablist" aria-label="Modalità dati lavoro dipendente">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isPdfMode}
                  className={`finanze-mode-opt ${isPdfMode ? 'active' : ''}`}
                  onClick={() => handleSetEmploymentMode('pdf')}
                >
                  <FileText size={14} />
                  <span>Carica cedolini PDF</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isPdfMode}
                  className={`finanze-mode-opt ${!isPdfMode ? 'active' : ''}`}
                  onClick={() => handleSetEmploymentMode('manual')}
                >
                  <Pencil size={14} />
                  <span>Inserimento manuale</span>
                </button>
              </div>
            </div>

            {isPdfMode ? (
              /* ---- MODALITÀ A: CARICAMENTO CEDOLINI PDF (PASSAGGIO 1 AI) ---- */
              <>
                <div className="finanze-generate-meta">
                  {renderAiControls('lettura cedolini PDF')}
                  <span className="finanze-step-flow-pill">
                    <Sparkles size={12} />
                    <span>Passaggio 1/2 · Estrazione AI</span>
                  </span>
                </div>

                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  style={{ display: 'none' }}
                  aria-label="Seleziona file PDF cedolini"
                  onChange={(e) => {
                    handleAddPdfFiles(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />

                <div
                  role="button"
                  tabIndex={0}
                  className={`finanze-pdf-dropzone ${pdfDragging ? 'dragging' : ''}`}
                  onClick={() => pdfInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      pdfInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setPdfDragging(true);
                  }}
                  onDragLeave={() => setPdfDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setPdfDragging(false);
                    handleAddPdfFiles(e.dataTransfer.files);
                  }}
                >
                  <div className="finanze-pdf-dropzone-info">
                    <span className="finanze-pdf-dropzone-icon" aria-hidden="true">
                      <Upload size={18} />
                    </span>
                    <div className="finanze-pdf-dropzone-text">
                      <strong>
                        {pdfFiles.length > 0
                          ? 'Aggiungi altri cedolini PDF'
                          : pdfData
                            ? 'Carica nuovi cedolini PDF per aggiornare i dati'
                            : 'Carica i tuoi cedolini (o CU) in PDF'}
                      </strong>
                      <span>
                        {canUseNativePdf
                          ? 'Trascina qui uno o più file PDF (anche un PDF unico con tutti i mesi) · Invio diretto del PDF originale a Gemini senza ricostruzione testo'
                          : 'Trascina qui uno o più file PDF (anche un PDF unico con tutti i mesi) · Estrazione testo automatica (seleziona Gemini per l’invio diretto del PDF nativo)'}
                      </span>
                    </div>
                  </div>
                  <span className="finanze-pill-btn tonal" aria-hidden="true">
                    <Upload size={13} />
                    <span>Scegli PDF</span>
                  </span>
                </div>

                {pdfFiles.length > 0 && (
                  <>
                    <div className="finanze-pdf-file-list">
                      {pdfFiles.map((file, idx) => (
                        <span key={`${file.name}-${file.size}`} className="finanze-pdf-file-chip">
                          <FileText size={13} />
                          <span className="finanze-pdf-file-name" title={file.name}>
                            {file.name}
                          </span>
                          <span className="finanze-pdf-file-size">{formatFileSize(file.size)}</span>
                          <button
                            type="button"
                            className="finanze-pdf-file-remove"
                            aria-label={`Rimuovi ${file.name}`}
                            disabled={pdfExtracting}
                            onClick={() => handleRemovePdfFile(idx)}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>

                    {pdfExpiresAt !== null && (
                      <div className="finanze-hint-line">
                        Rimozione automatica dei PDF dal browser tra circa{' '}
                        <strong>
                          {Math.max(1, Math.ceil((pdfExpiresAt - Date.now()) / 60_000))} min
                        </strong>{' '}
                        (scadenza 1 ora per privacy · mai caricati su Google Drive).
                      </div>
                    )}

                    <div className="finanze-pdf-actions-row">
                      {pdfExtracting ? (
                        <span className="finanze-pdf-progress">
                          <Loader2 size={15} className="spin" />
                          <span>{pdfProgressText || 'Analisi PDF in corso…'}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="finanze-pill-btn tonal"
                          onClick={() => {
                            setPdfFiles([]);
                            setPdfExpiresAt(null);
                            setPdfError(null);
                            void deleteFinanzePayslipPdfs(
                              activeProfile.anno,
                              activeProfile.activeSimulationId
                            );
                          }}
                        >
                          <Trash2 size={13} />
                          <span>Svuota elenco</span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="finanze-pill-btn primary"
                        disabled={pdfExtracting || generating}
                        onClick={() => void handleExtractFromPdfs()}
                      >
                        {pdfExtracting ? (
                          <>
                            <Loader2 size={14} className="spin" />
                            <span>Lettura cedolini in corso…</span>
                          </>
                        ) : (
                          <>
                            <Sparkles size={14} />
                            <span>Estrai dati da {pdfFiles.length} PDF con AI</span>
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}

                {pdfError && (
                  <div className="finanze-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <div>
                      <strong>Lettura PDF non riuscita</strong>
                      <p>{pdfError}</p>
                    </div>
                    <button
                      type="button"
                      className="finanze-pill-btn tonal"
                      onClick={() => window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'))}
                    >
                      Impostazioni AI
                    </button>
                  </div>
                )}

                {/* Riepilogo persistente dei dati reali estratti dai cedolini */}
                {pdfData && (
                  <div className="finanze-pdf-result-box">
                    <div className="finanze-pdf-result-head">
                      <div className="finanze-pdf-result-title">
                        <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          <strong>
                            Dati lavoro dipendente estratti da {pdfData.fileNames.length} PDF ({pdfData.provider} · {pdfData.model})
                          </strong>
                          <p>{pdfData.sintesiEstrazione}</p>
                        </div>
                      </div>
                    </div>

                    {/* Griglia sintetica dei numeri chiave estratti dai cedolini */}
                    <div className="finanze-pdf-metrics-grid">
                      {pdfData.imponibileFiscaleDipendente !== null && (
                        <div className="finanze-detr-pill">
                          <span>Imponibile fiscale reale</span>
                          <strong>{formatEuro(pdfData.imponibileFiscaleDipendente)}</strong>
                        </div>
                      )}
                      {inputSummary.ralAnnuaEffettiva > 0 && (
                        <div className="finanze-detr-pill">
                          <span>RAL annua rilevata</span>
                          <strong>{formatEuro(inputSummary.ralAnnuaEffettiva)}</strong>
                        </div>
                      )}
                      <div className="finanze-detr-pill">
                        <span>Giorni lavoro dipendente</span>
                        <strong>{pdfData.giorniLavoroDipendente ?? activeProfile.giorniLavoroDipendente} gg</strong>
                      </div>
                      <div className="finanze-detr-pill">
                        <span>Fondo Pensione (dip. + az.)</span>
                        <strong>
                          {formatEuro(inputSummary.fpDipendenteEuro + inputSummary.fpAziendaEuro)}
                        </strong>
                      </div>
                      {pdfData.contributiInpsDipendente !== null && (
                        <div className="finanze-detr-pill">
                          <span>Contributi INPS reali</span>
                          <strong>{formatEuro(pdfData.contributiInpsDipendente)}</strong>
                        </div>
                      )}
                      {pdfData.irpefTrattenutaCedolini !== null && (
                        <div className="finanze-detr-pill">
                          <span>IRPEF già trattenuta</span>
                          <strong>{formatEuro(pdfData.irpefTrattenutaCedolini)}</strong>
                        </div>
                      )}
                      {pdfData.detrazioniApplicateCedolini !== null && (
                        <div className="finanze-detr-pill">
                          <span>Detrazioni già in busta paga</span>
                          <strong>{formatEuro(pdfData.detrazioniApplicateCedolini)}</strong>
                        </div>
                      )}
                      {pdfData.bonusCuneoErogatoCedolini !== null &&
                        pdfData.bonusCuneoErogatoCedolini > 0 && (
                          <div className="finanze-detr-pill">
                            <span>Bonus cuneo erogato</span>
                            <strong>{formatEuro(pdfData.bonusCuneoErogatoCedolini)}</strong>
                          </div>
                        )}
                    </div>

                    {pdfData.mesiRilevati.length > 0 && (
                      <div className="finanze-pdf-months-strip">
                        <span className="finanze-ral-quick-label">Mesi rilevati:</span>
                        {pdfData.mesiRilevati.map((m, i) => (
                          <span key={i} className="finanze-period-chip">
                            {m}
                          </span>
                        ))}
                      </div>
                    )}

                    {pdfData.campiEstratti.length > 0 && (
                      <div className="finanze-pdf-fields-grid">
                        {pdfData.campiEstratti.map((f, i) => (
                          <div key={i} className="finanze-pdf-field-pill">
                            <div className="finanze-pdf-field-pill-top">
                              <span>{f.campo}</span>
                              <strong>{f.valore}</strong>
                            </div>
                            {f.fonte && <small>{f.fonte}</small>}
                          </div>
                        ))}
                      </div>
                    )}

                    {pdfData.noteVerifica.length > 0 && (
                      <div className="finanze-checklist-box">
                        <strong>Note dai cedolini</strong>
                        <ul>
                          {pdfData.noteVerifica.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="finanze-pdf-result-footer">
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="finanze-pill-btn tonal"
                          onClick={handleClearPdfData}
                        >
                          <Trash2 size={13} />
                          <span>Rimuovi dati PDF</span>
                        </button>
                        <button
                          type="button"
                          className="finanze-pill-btn tonal"
                          onClick={() => handleSetEmploymentMode('manual')}
                        >
                          <Pencil size={13} />
                          <span>Modifica valori a mano</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        className="finanze-pill-btn primary"
                        onClick={() =>
                          generateBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                        }
                      >
                        <Calculator size={14} />
                        <span>Vai a «Genera calcolo» (Passaggio 2/2)</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* ---- MODALITÀ B: INSERIMENTO MANUALE LAVORO DIPENDENTE ---- */
              <>
                <div className="finanze-manual-summary-strip">
                  <div className="finanze-summary-pill">
                    RAL effettiva {activeProfile.anno}:{' '}
                    <strong>{formatEuro(inputSummary.ralAnnuaEffettiva)}</strong>
                  </div>
                  <div className="finanze-summary-pill">
                    FP da busta paga:{' '}
                    <strong>{formatEuro(inputSummary.fpDipendenteEuro + inputSummary.fpAziendaEuro)}</strong>
                  </div>
                </div>

                <div className="finanze-two-col-inputs">
                  <label className="finanze-field-box">
                    <span className="finanze-field-label">Anno fiscale</span>
                    <span className="finanze-field-hint">Normativa IRPEF e detrazioni applicate</span>
                    <NumericInput
                      value={activeProfile.anno}
                      min={2000}
                      max={2100}
                      integer
                      ariaLabel="Anno fiscale"
                      onCommit={(nextYear) => {
                        if (nextYear === activeProfile.anno) return;
                        const key = String(nextYear);
                        if (data.years[key]) {
                          onChangeData({ ...data, activeYear: nextYear });
                        } else {
                          const moved: FinanzeYearProfile = { ...activeProfile, anno: nextYear };
                          const nextYears = { ...data.years };
                          delete nextYears[String(activeProfile.anno)];
                          nextYears[key] = moved;
                          onChangeData({ ...data, activeYear: nextYear, years: nextYears });
                        }
                      }}
                    />
                  </label>

                  <div className="finanze-field-box">
                    <span className="finanze-field-label">Giorni di lavoro da dipendente</span>
                    <div className="finanze-field-inline-row">
                      <NumericInput
                        value={activeProfile.giorniLavoroDipendente}
                        min={0}
                        max={366}
                        integer
                        suffix="gg"
                        ariaLabel="Giorni di lavoro da dipendente"
                        onCommit={(val) =>
                          updateActiveProfile((prev) => ({ ...prev, giorniLavoroDipendente: val }))
                        }
                      />
                      <div className="finanze-quick-chips">
                        {[365, 366, 180].map((d) => (
                          <button
                            key={d}
                            type="button"
                            className={`finanze-inline-chip ${activeProfile.giorniLavoroDipendente === d ? 'active' : 'subtle'}`}
                            onClick={() =>
                              updateActiveProfile((prev) => ({ ...prev, giorniLavoroDipendente: d }))
                            }
                          >
                            {d} gg
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Impostazione rapida RAL uguale per tutti i 12 mesi */}
                <div className="finanze-ral-toolbar">
                  <div className="finanze-ral-quick">
                    <span className="finanze-ral-quick-label">RAL base:</span>
                    <NumericInput
                      value={quickRalValue}
                      suffix="€"
                      min={0}
                      ariaLabel="RAL base da applicare a tutti i mesi"
                      onCommit={setQuickRalValue}
                    />
                    <button
                      type="button"
                      className="finanze-pill-btn tonal"
                      onClick={handleApplyQuickRal}
                    >
                      Applica a tutti i 12 mesi
                    </button>
                  </div>
                  <div className="finanze-ral-periods">
                    {inputSummary.ralPeriodi.map((p, idx) => (
                      <span key={idx} className="finanze-period-chip">
                        {p.fromMonth === p.toMonth ? p.fromMonth : `${p.fromMonth}–${p.toMonth}`}:{' '}
                        <strong>{formatEuro(p.ral)}</strong>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Griglia 12 mesi RAL */}
                <div className="finanze-months-grid">
                  {FINANZE_MONTH_SHORT.map((shortName, idx) => {
                    const monthVal = activeProfile.ralMensili[idx] ?? 0;
                    const differsFromNext =
                      idx < 11 && Math.abs((activeProfile.ralMensili[idx + 1] ?? 0) - monthVal) > 0.01;
                    return (
                      <div key={shortName} className="finanze-month-cell">
                        <div className="finanze-month-cell-head">
                          <span className="finanze-month-name">{FINANZE_MONTH_NAMES[idx]}</span>
                          {idx < 11 && (
                            <button
                              type="button"
                              className={`finanze-propagate-btn ${differsFromNext ? 'highlight' : ''}`}
                              title={`Copia ${formatEuro(monthVal)} da ${FINANZE_MONTH_NAMES[idx]} fino a Dicembre`}
                              onClick={() => handlePropagateMonthRal(idx)}
                            >
                              <span>→ Dic</span>
                            </button>
                          )}
                        </div>
                        <NumericInput
                          value={monthVal}
                          suffix="€"
                          min={0}
                          compact
                          ariaLabel={`RAL ${FINANZE_MONTH_NAMES[idx]}`}
                          onCommit={(val) => handleSetMonthRal(idx, val)}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Versamenti Fondo Pensione da busta paga */}
                <div className="finanze-inputs-list">
                  <div className="finanze-input-row">
                    <div className="finanze-input-info">
                      <strong>Quanto hai versato tu nel Fondo Pensione (da busta paga)</strong>
                      <span>
                        Equivalente stimato:{' '}
                        <strong>{formatEuro(inputSummary.fpDipendenteEuro)}</strong> / anno
                      </span>
                    </div>
                    <div className="finanze-dual-control">
                      <div className="finanze-segmented-bool" role="radiogroup" aria-label="Unità versamento dipendente">
                        {(['percent', 'amount'] as ContributionMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            role="radio"
                            aria-checked={activeProfile.fondoPensioneDipendente.mode === m}
                            className={`finanze-seg-opt ${activeProfile.fondoPensioneDipendente.mode === m ? 'active' : ''}`}
                            onClick={() =>
                              updateActiveProfile((prev) => ({
                                ...prev,
                                fondoPensioneDipendente: {
                                  mode: m,
                                  value:
                                    m === 'amount'
                                      ? +inputSummary.fpDipendenteEuro.toFixed(2)
                                      : inputSummary.ralAnnuaEffettiva > 0
                                        ? +((inputSummary.fpDipendenteEuro / inputSummary.ralAnnuaEffettiva) * 100).toFixed(2)
                                        : 0,
                                },
                              }))
                            }
                          >
                            {m === 'percent' ? '%' : '€'}
                          </button>
                        ))}
                      </div>
                      <NumericInput
                        value={activeProfile.fondoPensioneDipendente.value}
                        suffix={activeProfile.fondoPensioneDipendente.mode === 'percent' ? '%' : '€'}
                        min={0}
                        max={activeProfile.fondoPensioneDipendente.mode === 'percent' ? 100 : undefined}
                        ariaLabel="Versamento dipendente nel Fondo Pensione"
                        onCommit={(val) =>
                          updateActiveProfile((prev) => ({
                            ...prev,
                            fondoPensioneDipendente: { ...prev.fondoPensioneDipendente, value: val },
                          }))
                        }
                      />
                    </div>
                  </div>

                  <div className="finanze-input-row">
                    <div className="finanze-input-info">
                      <strong>Quanto ha versato l&apos;azienda nel Fondo Pensione</strong>
                      <span>
                        Equivalente stimato: <strong>{formatEuro(inputSummary.fpAziendaEuro)}</strong> / anno (concorre al plafond deducibile)
                      </span>
                    </div>
                    <div className="finanze-dual-control">
                      <div className="finanze-segmented-bool" role="radiogroup" aria-label="Unità versamento azienda">
                        {(['percent', 'amount'] as ContributionMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            role="radio"
                            aria-checked={activeProfile.fondoPensioneAzienda.mode === m}
                            className={`finanze-seg-opt ${activeProfile.fondoPensioneAzienda.mode === m ? 'active' : ''}`}
                            onClick={() =>
                              updateActiveProfile((prev) => ({
                                ...prev,
                                fondoPensioneAzienda: {
                                  mode: m,
                                  value:
                                    m === 'amount'
                                      ? +inputSummary.fpAziendaEuro.toFixed(2)
                                      : inputSummary.ralAnnuaEffettiva > 0
                                        ? +((inputSummary.fpAziendaEuro / inputSummary.ralAnnuaEffettiva) * 100).toFixed(2)
                                        : 0,
                                },
                              }))
                            }
                          >
                            {m === 'percent' ? '%' : '€'}
                          </button>
                        ))}
                      </div>
                      <NumericInput
                        value={activeProfile.fondoPensioneAzienda.value}
                        suffix={activeProfile.fondoPensioneAzienda.mode === 'percent' ? '%' : '€'}
                        min={0}
                        max={activeProfile.fondoPensioneAzienda.mode === 'percent' ? 100 : undefined}
                        ariaLabel="Versamento azienda nel Fondo Pensione"
                        onCommit={(val) =>
                          updateActiveProfile((prev) => ({
                            ...prev,
                            fondoPensioneAzienda: { ...prev.fondoPensioneAzienda, value: val },
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>

                {/* Aliquota INPS opzionale */}
                <div className="finanze-advanced-wrap">
                  <button
                    type="button"
                    className="finanze-advanced-toggle"
                    aria-expanded={showManualInps}
                    onClick={() => setShowManualInps((v) => !v)}
                  >
                    <span>Aliquota contributi INPS dipendente ({activeProfile.aliquotaInpsDipendente}%)</span>
                    {showManualInps ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {showManualInps && (
                    <div className="finanze-advanced-body">
                      <div className="finanze-input-row">
                        <div className="finanze-input-info">
                          <strong>Aliquota contributi INPS a carico dipendente</strong>
                          <span>Standard settore privato: 9,19% (usata per passare dalla RAL al reddito complessivo IRPEF).</span>
                        </div>
                        <NumericInput
                          value={activeProfile.aliquotaInpsDipendente}
                          suffix="%"
                          min={0}
                          max={35}
                          ariaLabel="Aliquota contributi INPS dipendente"
                          onCommit={(val) =>
                            updateActiveProfile((prev) => ({ ...prev, aliquotaInpsDipendente: val }))
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>

          {/* SEZIONE 2: SEMPRE MANUALE — ALTRI CAMPI FUORI DAL LAVORO DIPENDENTE */}
          <section className="finanze-card" aria-label="Altri campi fuori dal lavoro dipendente">
            <div className="finanze-card-head">
              <div className="finanze-card-title">
                <span className="finanze-step-badge">2</span>
                <div>
                  <h3>Altri campi fuori dal lavoro dipendente</h3>
                  <p>
                    Sempre modificabili manualmente: oneri deducibili extra, spese detraibili, detrazioni 730 e altri redditi non presenti in busta paga.
                  </p>
                </div>
              </div>
              <div className="finanze-summary-pill">
                Totale Fondo Pensione: <strong>{formatEuro(inputSummary.fpTotaleVersatoEuro)}</strong>
              </div>
            </div>

            <div className="finanze-inputs-list">
              <div className="finanze-input-row">
                <div className="finanze-input-info">
                  <strong>Versamento volontario extra nel Fondo Pensione</strong>
                  <span>Bonifico personale volontario effettuato (o che stai simulando di fare) entro il 31/12.</span>
                </div>
                <NumericInput
                  value={activeProfile.fondoPensioneVolontario}
                  suffix="€"
                  min={0}
                  ariaLabel="Versamento volontario nel Fondo Pensione"
                  onCommit={(val) =>
                    updateActiveProfile((prev) => ({ ...prev, fondoPensioneVolontario: val }))
                  }
                />
              </div>

              <div className="finanze-input-row">
                <div className="finanze-input-info">
                  <strong>Riscatto laurea</strong>
                  <span>Importo versato nell&apos;anno {activeProfile.anno} e tipologia scelta.</span>
                </div>
                <div className="finanze-dual-control">
                  <div className="finanze-segmented-bool" role="radiogroup" aria-label="Tipologia riscatto laurea">
                    {(['agevolato', 'ordinario'] as RiscattoLaureaTipo[]).map((tipo) => (
                      <button
                        key={tipo}
                        type="button"
                        role="radio"
                        aria-checked={activeProfile.riscattoLaureaTipo === tipo}
                        className={`finanze-seg-opt ${activeProfile.riscattoLaureaTipo === tipo ? 'active' : ''}`}
                        onClick={() =>
                          updateActiveProfile((prev) => ({ ...prev, riscattoLaureaTipo: tipo }))
                        }
                      >
                        {tipo === 'agevolato' ? 'Agevolato' : 'Ordinario'}
                      </button>
                    ))}
                  </div>
                  <NumericInput
                    value={activeProfile.riscattoLaureaImporto}
                    suffix="€"
                    min={0}
                    ariaLabel="Importo versato nel riscatto laurea"
                    onCommit={(val) =>
                      updateActiveProfile((prev) => ({ ...prev, riscattoLaureaImporto: val }))
                    }
                  />
                </div>
              </div>

              <div className="finanze-input-row">
                <div className="finanze-input-info">
                  <strong>Spese sanitarie</strong>
                  <span>Totale lordo sostenuto (l&apos;AI applicherà automaticamente la franchigia prevista).</span>
                </div>
                <NumericInput
                  value={activeProfile.speseSanitarie}
                  suffix="€"
                  min={0}
                  ariaLabel="Spese sanitarie"
                  onCommit={(val) =>
                    updateActiveProfile((prev) => ({ ...prev, speseSanitarie: val }))
                  }
                />
              </div>

              <div className="finanze-input-row">
                <div className="finanze-input-info">
                  <strong>Altre spese detraibili al 19%</strong>
                  <span>Interessi mutuo, assicurazioni vita/infortuni, trasporto pubblico, sport figli, veterinario, ecc.</span>
                </div>
                <NumericInput
                  value={activeProfile.altreSpeseDetraibili19}
                  suffix="€"
                  min={0}
                  ariaLabel="Altre spese detraibili al 19%"
                  onCommit={(val) =>
                    updateActiveProfile((prev) => ({ ...prev, altreSpeseDetraibili19: val }))
                  }
                />
              </div>

              <div className="finanze-input-row">
                <div className="finanze-input-info">
                  <strong>Detrazioni dirette in 730</strong>
                  <span>Quota annua già netta di detrazione (es. affitto, ristrutturazione 50%, ecobonus, bonus mobili).</span>
                </div>
                <NumericInput
                  value={activeProfile.detrazioniDirette730}
                  suffix="€"
                  min={0}
                  ariaLabel="Detrazioni dirette in 730"
                  onCommit={(val) =>
                    updateActiveProfile((prev) => ({ ...prev, detrazioniDirette730: val }))
                  }
                />
              </div>

              {/* Lista dinamica: Altri redditi imponibili IRPEF (CU PDF o configurazione manuale per ogni voce) */}
              <div className="finanze-extra-incomes-box" aria-label="Altri redditi imponibili IRPEF">
                <div className="finanze-extra-incomes-head">
                  <div className="finanze-input-info">
                    <strong>Altri redditi imponibili IRPEF</strong>
                    <span>
                      Borse di studio imponibili, prestazioni occasionali, affitti ordinari, seconde CU o altri redditi extra.
                    </span>
                  </div>
                  <div className="finanze-extra-incomes-head-right">
                    <span className="finanze-summary-pill">
                      Totale: <strong>{formatEuro(inputSummary.altriRedditiTotaleEuro)}</strong>
                      {activeProfile.altriRedditiItems.length > 0 && (
                        <> ({activeProfile.altriRedditiItems.length})</>
                      )}
                    </span>
                    <button
                      type="button"
                      className="finanze-pill-btn tonal"
                      onClick={() => handleAddExtraIncome('manual')}
                    >
                      <Plus size={14} />
                      <span>Aggiungi reddito</span>
                    </button>
                  </div>
                </div>

                {activeProfile.altriRedditiItems.length > 0 && (
                  <div className="finanze-extra-incomes-list">
                    {activeProfile.altriRedditiItems.map((item, idx) => {
                      const isCuMode = item.mode === 'cu_pdf';
                      const pendingFile = extraCuFiles[item.id] ?? null;
                      const isExtractingThis = extraCuExtractingId === item.id;
                      const itemError = extraCuErrors[item.id] ?? null;
                      const fileInputId = `finanze-cu-input-${item.id}`;

                      return (
                        <article key={item.id} className="finanze-extra-income-card">
                          <div className="finanze-extra-income-card-top">
                            <span className="finanze-extra-income-index">
                              Reddito extra #{idx + 1}
                            </span>

                            <div className="finanze-extra-income-top-actions">
                              <div
                                className="finanze-mode-switch compact"
                                role="tablist"
                                aria-label={`Modalità inserimento reddito extra ${idx + 1}`}
                              >
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={isCuMode}
                                  className={`finanze-mode-opt ${isCuMode ? 'active' : ''}`}
                                  onClick={() =>
                                    handleUpdateExtraIncomeItem(item.id, { mode: 'cu_pdf' })
                                  }
                                >
                                  <FileText size={13} />
                                  <span>Carica CU PDF</span>
                                </button>
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={!isCuMode}
                                  className={`finanze-mode-opt ${!isCuMode ? 'active' : ''}`}
                                  onClick={() =>
                                    handleUpdateExtraIncomeItem(item.id, { mode: 'manual' })
                                  }
                                >
                                  <Pencil size={13} />
                                  <span>Manuale</span>
                                </button>
                              </div>

                              <button
                                type="button"
                                className="finanze-pdf-file-remove"
                                title="Rimuovi questo reddito"
                                aria-label={`Rimuovi reddito extra ${idx + 1}`}
                                onClick={() => handleRemoveExtraIncome(item.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>

                          {isCuMode && (
                            <div className="finanze-extra-cu-box">
                              <input
                                id={fileInputId}
                                type="file"
                                accept="application/pdf,.pdf"
                                style={{ display: 'none' }}
                                aria-label={`Seleziona CU PDF per reddito extra ${idx + 1}`}
                                onChange={(e) => {
                                  handleSelectExtraCuFile(item.id, e.target.files?.[0] ?? null);
                                  e.currentTarget.value = '';
                                }}
                              />
                              <div className="finanze-extra-cu-row">
                                <label htmlFor={fileInputId} className="finanze-pill-btn tonal">
                                  <Upload size={13} />
                                  <span>
                                    {pendingFile
                                      ? pendingFile.name
                                      : item.cuFileName
                                        ? `Cambia PDF (${item.cuFileName})`
                                        : 'Scegli CU o ricevuta PDF'}
                                  </span>
                                </label>

                                {pendingFile && (
                                  <button
                                    type="button"
                                    className="finanze-pill-btn primary"
                                    disabled={isExtractingThis || Boolean(extraCuExtractingId)}
                                    onClick={() => void handleExtractExtraIncomeCu(item.id)}
                                  >
                                    {isExtractingThis ? (
                                      <>
                                        <Loader2 size={13} className="spin" />
                                        <span>Lettura CU in corso…</span>
                                      </>
                                    ) : (
                                      <>
                                        <Sparkles size={13} />
                                        <span>Estrai dati da CU con AI</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {item.cuFileName && !pendingFile && (
                                  <span className="finanze-cu-done-pill">
                                    <CheckCircle2 size={13} />
                                    <span>CU letta: {item.cuFileName}</span>
                                  </span>
                                )}
                              </div>

                              {itemError && (
                                <div className="finanze-error-banner" role="alert">
                                  <AlertCircle size={15} />
                                  <p>{itemError}</p>
                                </div>
                              )}
                            </div>
                          )}

                          {(!isCuMode || Boolean(item.cuFileName) || item.importo > 0) && (
                            <div className="finanze-extra-income-grid">
                              <label className="finanze-mini-field">
                                <span>Tipologia reddito</span>
                                <select
                                  className="finanze-select-input"
                                  value={item.categoria}
                                  onChange={(e) =>
                                    handleUpdateExtraIncomeItem(item.id, {
                                      categoria: e.target.value as ExtraIncomeCategory,
                                    })
                                  }
                                >
                                  {(Object.keys(EXTRA_INCOME_CATEGORY_LABELS) as ExtraIncomeCategory[]).map(
                                    (cat) => (
                                      <option key={cat} value={cat}>
                                        {EXTRA_INCOME_CATEGORY_LABELS[cat]}
                                      </option>
                                    )
                                  )}
                                </select>
                              </label>

                              <label className="finanze-mini-field">
                                <span>Descrizione (es. Borsa Master II livello)</span>
                                <input
                                  type="text"
                                  className="finanze-text-input"
                                  placeholder="Es. Borsa Master II livello Università..."
                                  value={item.descrizione}
                                  onChange={(e) =>
                                    handleUpdateExtraIncomeItem(item.id, {
                                      descrizione: e.target.value,
                                    })
                                  }
                                />
                              </label>

                              <div className="finanze-mini-field">
                                <span>Importo ({item.tipoImporto === 'lordo' ? 'Lordo imponibile IRPEF, esclusa IRAP' : 'Netto ricevuto'})</span>
                                <div className="finanze-dual-control">
                                  <div
                                    className="finanze-segmented-bool compact"
                                    role="radiogroup"
                                    aria-label={`Tipo importo reddito extra ${idx + 1}`}
                                  >
                                    {(['lordo', 'netto'] as ExtraIncomeAmountKind[]).map((kind) => (
                                      <button
                                        key={kind}
                                        type="button"
                                        role="radio"
                                        aria-checked={item.tipoImporto === kind}
                                        className={`finanze-seg-opt ${item.tipoImporto === kind ? 'active' : ''}`}
                                        onClick={() =>
                                          handleUpdateExtraIncomeItem(item.id, {
                                            tipoImporto: kind,
                                          })
                                        }
                                      >
                                        {kind === 'lordo' ? 'Lordo CU' : 'Netto'}
                                      </button>
                                    ))}
                                  </div>
                                  <NumericInput
                                    value={item.importo}
                                    suffix="€"
                                    min={0}
                                    compact
                                    ariaLabel={`Importo reddito extra ${idx + 1}`}
                                    onCommit={(val) =>
                                      handleUpdateExtraIncomeItem(item.id, { importo: val })
                                    }
                                  />
                                </div>
                              </div>

                              <div className="finanze-mini-field">
                                <span>IRPEF già trattenuta (per conguaglio 730)</span>
                                <NumericInput
                                  value={item.ritenutaIrpef}
                                  suffix="€"
                                  min={0}
                                  compact
                                  ariaLabel={`IRPEF già trattenuta reddito extra ${idx + 1}`}
                                  onCommit={(val) =>
                                    handleUpdateExtraIncomeItem(item.id, { ritenutaIrpef: val })
                                  }
                                />
                              </div>

                              <div className="finanze-mini-field">
                                <span>Addizionali già trattenute (opzionale)</span>
                                <NumericInput
                                  value={item.addizionaliTrattenute}
                                  suffix="€"
                                  min={0}
                                  compact
                                  ariaLabel={`Addizionali trattenute reddito extra ${idx + 1}`}
                                  onCommit={(val) =>
                                    handleUpdateExtraIncomeItem(item.id, {
                                      addizionaliTrattenute: val,
                                    })
                                  }
                                />
                              </div>

                              <label className="finanze-mini-field">
                                <span>Nota breve per l&apos;AI (opzionale)</span>
                                <input
                                  type="text"
                                  className="finanze-text-input"
                                  placeholder="Es. Già al netto IRAP 8,5%, CU punto 2..."
                                  value={item.cuNote ?? ''}
                                  onChange={(e) =>
                                    handleUpdateExtraIncomeItem(item.id, {
                                      cuNote: e.target.value,
                                    })
                                  }
                                />
                              </label>
                            </div>
                          )}
                        </article>
                      );
                    })}

                    <div className="finanze-extra-income-guide" role="note">
                      <strong>Come compilare questi campi:</strong>
                      <ul>
                        <li>
                          <strong>Hai solo il bonifico netto</strong> (non conosci le ritenute esatte): scegli <strong>Netto</strong>, inserisci l&apos;importo ricevuto, lascia <strong>IRPEF già trattenuta = 0 €</strong> e <strong>Addizionali = 0 €</strong>, e scrivi nella nota breve <em>&ldquo;già tassato alla fonte, ritenute esatte non note&rdquo;</em>.
                        </li>
                        <li>
                          <strong>Conosci IRPEF e addizionali già trattenute (o hai la CU):</strong> scegli <strong>Lordo CU</strong> (esclusa eventuale IRAP ente) e compila le due quote trattenute — oppure lascia <strong>Netto</strong> con le ritenute compilate (l&apos;AI ricostruirà il lordo sommandoli), oppure carica direttamente il <strong>PDF della CU</strong>.
                        </li>
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Opzioni facoltative (prima occupazione post-2007 e note extra per l'AI) */}
            <div className="finanze-advanced-wrap">
              <button
                type="button"
                className="finanze-advanced-toggle"
                aria-expanded={showExtraAdvanced}
                onClick={() => setShowExtraAdvanced((v) => !v)}
              >
                <span>Opzioni aggiuntive (extra plafond giovani, note di contesto per l&apos;AI)</span>
                {showExtraAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showExtraAdvanced && (
                <div className="finanze-advanced-body">
                  <div className="finanze-input-row">
                    <div className="finanze-input-info">
                      <strong>Prima occupazione post-2007 (extra plafond giovani FP)</strong>
                      <span>Attivalo se rientri nel regime lavoratori di prima occupazione post 01/01/2007.</span>
                    </div>
                    <div className="finanze-segmented-bool">
                      <button
                        type="button"
                        className={`finanze-seg-opt ${!activeProfile.primaOccupazionePost2007 ? 'active' : ''}`}
                        onClick={() =>
                          updateActiveProfile((prev) => ({
                            ...prev,
                            primaOccupazionePost2007: false,
                          }))
                        }
                      >
                        No
                      </button>
                      <button
                        type="button"
                        className={`finanze-seg-opt ${activeProfile.primaOccupazionePost2007 ? 'active' : ''}`}
                        onClick={() =>
                          updateActiveProfile((prev) => ({
                            ...prev,
                            primaOccupazionePost2007: true,
                          }))
                        }
                      >
                        Sì
                      </button>
                    </div>
                  </div>

                  <div className="finanze-input-row">
                    <div className="finanze-input-info">
                      <strong>Note / contesto aggiuntivo per l&apos;AI</strong>
                      <span>Es. regione/comune per addizionali, figli a carico, premi di produzione, rientro cervelli, ecc.</span>
                    </div>
                    <input
                      type="text"
                      className="finanze-context-input"
                      placeholder="Es. Regione Lombardia, Comune Milano, 1 figlio a carico..."
                      value={activeProfile.noteAggiuntive}
                      onChange={(e) =>
                        updateActiveProfile((prev) => ({
                          ...prev,
                          noteAggiuntive: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* BARRA AZIONE PRINCIPALE: GENERA CALCOLO CON AI */}
          <section ref={generateBarRef} className="finanze-generate-bar">
            <div className="finanze-generate-meta">
              {renderAiControls('calcolo fiscale')}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {isPdfMode && (
                  <span className="finanze-step-flow-pill">
                    <Calculator size={12} />
                    <span>Passaggio 2/2 · Calcolo AI</span>
                  </span>
                )}
                <button
                  type="button"
                  className={`finanze-prompt-toggle ${customPromptOverride !== null ? 'modified' : ''}`}
                  onClick={() => setShowPromptPreview((v) => !v)}
                >
                  <Eye size={13} />
                  <span>
                    {showPromptPreview
                      ? 'Nascondi prompt'
                      : customPromptOverride !== null
                        ? 'Ispeziona prompt (modificato)'
                        : 'Ispeziona prompt'}
                  </span>
                </button>
              </div>
            </div>

            {showPromptPreview && (
              <div className="finanze-prompt-editor-box">
                <div className="finanze-prompt-editor-head">
                  <span className="finanze-prompt-editor-status">
                    {customPromptOverride !== null ? (
                      <>
                        <strong>Prompt personalizzato attivo</strong> — verrà inviato esattamente il testo qui sotto al clic su «Genera calcolo».
                      </>
                    ) : (
                      <>
                        <strong>Prompt modificabile</strong> — si aggiorna in automatico dai tuoi dati; modifica qui sotto per personalizzarlo prima del calcolo.
                      </>
                    )}
                  </span>
                  {customPromptOverride !== null && (
                    <button
                      type="button"
                      className="finanze-inline-chip subtle"
                      onClick={() => setCustomPromptOverride(null)}
                    >
                      <RotateCcw size={11} />
                      <span>Ripristina prompt automatico</span>
                    </button>
                  )}
                </div>
                <textarea
                  className="finanze-prompt-editor"
                  aria-label="Prompt calcolo fiscale modificabile"
                  rows={14}
                  spellCheck={false}
                  value={customPromptOverride ?? promptPreviewText}
                  onChange={(e) => setCustomPromptOverride(e.target.value)}
                />
              </div>
            )}

            <div className="finanze-generate-cta-row">
              <div className="finanze-live-chips">
                {isPdfMode ? (
                  pdfFiles.length > 0 ? (
                    <>
                      <span>
                        Fonte: <strong>Rilettura diretta da {pdfFiles.length} PDF</strong>
                      </span>
                      {inputSummary.fpVolontarioEuro > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            FP volontario: <strong>{formatEuro(inputSummary.fpVolontarioEuro)}</strong>
                          </span>
                        </>
                      )}
                      {inputSummary.altriRedditiTotaleEuro > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            Altri redditi: <strong>{formatEuro(inputSummary.altriRedditiTotaleEuro)}</strong>
                          </span>
                        </>
                      )}
                      {activeProfile.riscattoLaureaImporto > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            Riscatto ({activeProfile.riscattoLaureaTipo}):{' '}
                            <strong>{formatEuro(activeProfile.riscattoLaureaImporto)}</strong>
                          </span>
                        </>
                      )}
                    </>
                  ) : pdfData ? (
                    <>
                      <span>
                        Fonte: <strong>Dati estratti ({pdfData.fileNames.length} PDF)</strong> — ricarica i PDF sopra per farli rileggere direttamente
                      </span>
                      {inputSummary.altriRedditiTotaleEuro > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            Altri redditi: <strong>{formatEuro(inputSummary.altriRedditiTotaleEuro)}</strong>
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <span>
                      Carica prima i cedolini PDF nella sezione 1, oppure passa a{' '}
                      <button
                        type="button"
                        className="finanze-link-inline"
                        onClick={() => handleSetEmploymentMode('manual')}
                      >
                        Inserimento manuale
                      </button>
                      .
                    </span>
                  )
                ) : (
                  <>
                    <span>
                      RAL {activeProfile.anno}: <strong>{formatEuro(inputSummary.ralAnnuaEffettiva)}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Fondo Pensione: <strong>{formatEuro(inputSummary.fpTotaleVersatoEuro)}</strong>
                    </span>
                    {inputSummary.altriRedditiTotaleEuro > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          Altri redditi: <strong>{formatEuro(inputSummary.altriRedditiTotaleEuro)}</strong>
                        </span>
                      </>
                    )}
                    {activeProfile.riscattoLaureaImporto > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          Riscatto ({activeProfile.riscattoLaureaTipo}):{' '}
                          <strong>{formatEuro(activeProfile.riscattoLaureaImporto)}</strong>
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>

              <button
                type="button"
                className="finanze-generate-btn"
                disabled={generating || pdfExtracting || !canGenerate}
                onClick={() => void handleGenerateCalculation()}
              >
                {generating ? (
                  <>
                    <Loader2 size={17} className="spin" />
                    <span>{genProgressText || `Calcolo fiscale ${activeProfile.anno} in corso…`}</span>
                  </>
                ) : (
                  <>
                    <Calculator size={17} />
                    <span>Genera calcolo</span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>
            </div>

            {genError && (
              <div className="finanze-error-banner" role="alert">
                <AlertCircle size={16} />
                <div>
                  <strong>Impossibile completare il calcolo AI</strong>
                  <p>{genError}</p>
                </div>
                <button
                  type="button"
                  className="finanze-pill-btn tonal"
                  onClick={() => window.dispatchEvent(new CustomEvent('giorno:open-ai-settings'))}
                >
                  Impostazioni AI
                </button>
              </div>
            )}
          </section>

          {/* RISULTATI GENERATI DALL'AI — SEZIONE OUTPUT CHIARAMENTE SEPARATA */}
          {(generating || calc) && (
            <div ref={resultsRef} className="finanze-output-section" aria-label="Output calcolo fiscale">
              <div className="finanze-output-divider" role="separator">
                <span className="finanze-output-divider-pill">
                  <Sparkles size={13} />
                  <span>Output calcolo fiscale · Anno {calc?.anno ?? activeProfile.anno}</span>
                </span>
              </div>

              <div className="finanze-output-zone">
                {generating && !calc ? (
                  <div className="finanze-output-loading" role="status" aria-live="polite">
                    <Loader2 size={20} className="spin" />
                    <div>
                      <strong>Elaborazione del calcolo fiscale {activeProfile.anno} in corso…</strong>
                      <p>
                        L&apos;output precedente è stato rimosso. Attendi qualche secondo mentre{' '}
                        <strong>{getProviderDisplayName(activeProvider)}</strong> ({activeModelValue}) genera il nuovo riepilogo.
                      </p>
                    </div>
                  </div>
                ) : (
                  calc && (
                    <div className="finanze-results-stack">
                      <div className="finanze-results-banner">
                        <div className="finanze-results-banner-left">
                          <CheckCircle2 size={15} />
                          <span>
                            Calcolo generato per l&apos;anno <strong>{calc.anno}</strong> tramite{' '}
                            <strong>{calc.provider}</strong> ({calc.model})
                          </span>
                        </div>
                        <div className="finanze-results-banner-right">
                          <span className="finanze-results-time">
                            {new Date(calc.generatedAt).toLocaleString('it-IT', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <button
                            type="button"
                            className="finanze-inline-chip subtle"
                            onClick={handleClearCalculation}
                            title="Cancella questo output"
                          >
                            <Trash2 size={11} />
                            <span>Cancella output</span>
                          </button>
                        </div>
                      </div>

                      {calc.rawMarkdownFallback ? (
                <section className="finanze-card">
                  <div className="finanze-card-head">
                    <div className="finanze-card-title">
                      <Bot size={20} className="finanze-card-icon" />
                      <div>
                        <h3>Risultato calcolo AI ({calc.anno})</h3>
                        <p>Il modello ha restituito una risposta testuale estesa.</p>
                      </div>
                    </div>
                  </div>
                  <SimpleMarkdownBlock text={calc.rawMarkdownFallback} />
                </section>
              ) : (
                hasStructuredCalc && (
                  <>
                    {/* 5 HERO KPI CARDS RICHIESTE */}
                    <div className="finanze-kpi-grid five">
                      <article className="finanze-kpi-card">
                        <span className="finanze-kpi-label">Reddito complessivo annuo base</span>
                        <strong className="finanze-kpi-value">
                          {formatEuro(calc.redditoComplessivoBase.totale)}
                        </strong>
                        <span className="finanze-kpi-meta">Prima degli oneri deducibili</span>
                      </article>

                      <article className="finanze-kpi-card">
                        <span className="finanze-kpi-label">Reddito complessivo imponibile</span>
                        <strong className="finanze-kpi-value">
                          {formatEuro(calc.redditoComplessivoImponibile.totale)}
                        </strong>
                        <span className="finanze-kpi-meta">Base su cui si calcola l&apos;IRPEF</span>
                      </article>

                      <article className="finanze-kpi-card">
                        <span className="finanze-kpi-label">IRPEF lorda</span>
                        <strong className="finanze-kpi-value">
                          {formatEuro(calc.irpefLorda.totale)}
                        </strong>
                        <span className="finanze-kpi-meta">Imposta da scaglioni {calc.anno}</span>
                      </article>

                      <article className="finanze-kpi-card positive">
                        <span className="finanze-kpi-label">Totale detrazioni</span>
                        <strong className="finanze-kpi-value">
                          {formatEuro(calc.totaleDetrazioni.totale)}
                        </strong>
                        <span className="finanze-kpi-meta">Lavoro dipendente + spese + 730</span>
                      </article>

                      <article className="finanze-kpi-card accent">
                        <span className="finanze-kpi-label">IRPEF netta dovuta</span>
                        <strong className="finanze-kpi-value">
                          {formatEuro(calc.irpefNetta.totale)}
                        </strong>
                        <span className="finanze-kpi-meta">Dovuta su tutti i redditi (Lorda − Detrazioni)</span>
                      </article>
                    </div>

                    {/* CONGUAGLIO STIMATO 730: DOVUTA vs GIÀ VERSATA AD OGGI */}
                    {(() => {
                      const hasDipIrpef =
                        isPdfMode &&
                        pdfData?.irpefTrattenutaCedolini !== null &&
                        pdfData?.irpefTrattenutaCedolini !== undefined;
                      const dipIrpefLordaTrattenuta = hasDipIrpef
                        ? pdfData!.irpefTrattenutaCedolini!
                        : 0;
                      const bonusCuneoErogato =
                        hasDipIrpef &&
                        pdfData?.bonusCuneoErogatoCedolini !== null &&
                        pdfData?.bonusCuneoErogatoCedolini !== undefined
                          ? Math.max(0, pdfData.bonusCuneoErogatoCedolini)
                          : 0;
                      const dipIrpefVersata = hasDipIrpef
                        ? Math.max(0, dipIrpefLordaTrattenuta - bonusCuneoErogato)
                        : 0;
                      const extraIrpefVersata = inputSummary.altriRedditiRitenuteIrpefEuro;
                      const totaleIrpefVersata = dipIrpefVersata + extraIrpefVersata;
                      const hasAnyTrattenuta = hasDipIrpef || extraIrpefVersata > 0;
                      const saldo730 = totaleIrpefVersata - calc.irpefNetta.totale;
                      const isCredit = saldo730 > 0.005;
                      const isDebit = saldo730 < -0.005;

                      const dipLabel =
                        bonusCuneoErogato > 0
                          ? `Cedolini netti: ${formatEuro(dipIrpefVersata)} (${formatEuro(dipIrpefLordaTrattenuta)} − ${formatEuro(bonusCuneoErogato)} bonus cuneo)`
                          : `Cedolini: ${formatEuro(dipIrpefVersata)}`;

                      let versataDetail =
                        'Non rilevata: carica i cedolini PDF o inserisci le ritenute sugli altri redditi.';
                      if (hasDipIrpef && extraIrpefVersata > 0) {
                        versataDetail = `${dipLabel} + Altri redditi: ${formatEuro(extraIrpefVersata)}`;
                      } else if (hasDipIrpef) {
                        versataDetail =
                          activeProfile.altriRedditiItems.length > 0
                            ? `${dipLabel} — nessuna ritenuta indicata sugli altri redditi`
                            : dipLabel;
                      } else if (extraIrpefVersata > 0) {
                        versataDetail = `Solo ritenute altri redditi (${formatEuro(extraIrpefVersata)}) — in modalità manuale manca l'IRPEF da busta paga`;
                      }

                      const saldoToneClass = !hasAnyTrattenuta
                        ? ''
                        : isCredit
                          ? 'credit'
                          : isDebit
                            ? 'debit'
                            : '';

                      return (
                        <section className="finanze-conguaglio-card" aria-label="Conguaglio stimato 730">
                          <div className="finanze-conguaglio-head">
                            <Scale size={15} className="finanze-card-icon" />
                            <strong>Conguaglio stimato in 730 (IRPEF dovuta vs già versata ad oggi)</strong>
                          </div>
                          <div className="finanze-conguaglio-grid">
                            <article className="finanze-conguaglio-tile">
                              <span className="finanze-kpi-label">IRPEF netta dovuta ({calc.anno})</span>
                              <strong className="finanze-conguaglio-val">
                                {formatEuro(calc.irpefNetta.totale)}
                              </strong>
                              <span className="finanze-kpi-meta">
                                Imposta annua ricalcolata sommando tutte le fonti di reddito
                              </span>
                            </article>

                            <article className="finanze-conguaglio-tile">
                              <span className="finanze-kpi-label">IRPEF già versata ad oggi</span>
                              <strong className="finanze-conguaglio-val">
                                {hasAnyTrattenuta ? formatEuro(totaleIrpefVersata) : '—'}
                              </strong>
                              <span className="finanze-kpi-meta">{versataDetail}</span>
                            </article>

                            <article className={`finanze-conguaglio-tile saldo ${saldoToneClass}`}>
                              <span className="finanze-kpi-label">
                                {!hasAnyTrattenuta
                                  ? 'Saldo stimato 730'
                                  : isCredit
                                    ? 'Saldo stimato 730 · A credito'
                                    : isDebit
                                      ? 'Saldo stimato 730 · A debito'
                                      : 'Saldo stimato 730 · In pareggio'}
                              </span>
                              <strong className="finanze-conguaglio-val">
                                {!hasAnyTrattenuta ? '—' : formatSignedEuro(saldo730)}
                              </strong>
                              <span className="finanze-kpi-meta">
                                {!hasAnyTrattenuta
                                  ? 'Serve almeno l’IRPEF trattenuta da cedolini o CU per stimare credito/debito'
                                  : isCredit
                                    ? 'Rimborso IRPEF stimato (hai versato più del dovuto)'
                                    : isDebit
                                      ? 'Differenza IRPEF da versare a conguaglio (escluse addizionali locali)'
                                      : 'Le ritenute già versate coprono esattamente l’IRPEF dovuta'}
                              </span>
                            </article>
                          </div>
                        </section>
                      );
                    })()}

                    {/* DETTAGLIO PASSO-PASSO DI OGNI TOTALE */}
                    <section className="finanze-card">
                      <div className="finanze-card-head">
                        <div className="finanze-card-title">
                          <Calculator size={20} className="finanze-card-icon" />
                          <div>
                            <h3>Dettaglio di tutti i calcoli</h3>
                            <p>Ogni totale mostra tutte le singole voci, i rispettivi valori e la formula usata.</p>
                          </div>
                        </div>
                      </div>

                      <div className="finanze-breakdowns-grid">
                        <TotalBreakdownCard section={calc.redditoComplessivoBase} stepLabel="1" />
                        <TotalBreakdownCard section={calc.redditoComplessivoImponibile} stepLabel="2" />
                        <TotalBreakdownCard section={calc.irpefLorda} stepLabel="3" />
                        <TotalBreakdownCard section={calc.totaleDetrazioni} stepLabel="4" />
                        <TotalBreakdownCard section={calc.irpefNetta} stepLabel="5" accent />
                      </div>
                    </section>

                    {/* OTTIMIZZAZIONE FONDO PENSIONE & RISCATTO LAUREA */}
                    <section className="finanze-card">
                      <div className="finanze-card-head">
                        <div className="finanze-card-title">
                          <PiggyBank size={20} className="finanze-card-icon" />
                          <div>
                            <h3>Ottimizzazione: Fondo Pensione &amp; Riscatto Laurea</h3>
                            <p>Quanto spazio deducibile ti resta e come recuperare più soldi possibili.</p>
                          </div>
                        </div>
                        {calc.ottimizzazione.deducibileResiduoFondoPensione > 0 && (
                          <button
                            type="button"
                            className="finanze-pill-btn tonal"
                            onClick={() => {
                              const nextVol = +(
                                activeProfile.fondoPensioneVolontario +
                                calc.ottimizzazione.deducibileResiduoFondoPensione
                              ).toFixed(2);
                              updateActiveProfile((prev) => ({
                                ...prev,
                                fondoPensioneVolontario: nextVol,
                              }));
                              onNotify?.(
                                `Versamento volontario impostato a ${formatEuro(nextVol)}. Clicca "Genera calcolo" per ricalcolare.`
                              );
                            }}
                          >
                            <Sparkles size={14} />
                            <span>
                              Simula saturazione FP (+{formatEuro(calc.ottimizzazione.deducibileResiduoFondoPensione)})
                            </span>
                          </button>
                        )}
                      </div>

                      {calc.ottimizzazione.plafondFondoPensioneAnno > 0 && (
                        <div className="finanze-fp-meter">
                          <div className="finanze-fp-meter-labels">
                            <span>
                              Versato nel Fondo Pensione:{' '}
                              <strong>{formatEuro(calc.ottimizzazione.versatoFondoPensioneTotale)}</strong>
                            </span>
                            <span>
                              Plafond {calc.anno}:{' '}
                              <strong>{formatEuro(calc.ottimizzazione.plafondFondoPensioneAnno)}</strong>
                            </span>
                          </div>
                          <div className="finanze-progress-track">
                            <div
                              className="finanze-progress-seg dip"
                              style={{ width: `${fpSaturationPct}%` }}
                            />
                          </div>
                          <div className="finanze-opt-metrics">
                            <div className="finanze-detr-pill">
                              <span>Spazio residuo deducibile FP</span>
                              <strong>
                                {formatEuro(calc.ottimizzazione.deducibileResiduoFondoPensione)}
                              </strong>
                            </div>
                            <div className="finanze-detr-pill">
                              <span>Aliquota marginale effettiva</span>
                              <strong>
                                {formatPercent(calc.ottimizzazione.aliquotaMarginaleEffettivaPct)}
                              </strong>
                            </div>
                            <div className="finanze-detr-pill">
                              <span>Risparmio IRPEF già ottenuto</span>
                              <strong className="txt-credit">
                                {formatEuro(calc.ottimizzazione.risparmioFiscaleAttuale)}
                              </strong>
                              <small className="finanze-pill-subnote">
                                Grazie a FP/Riscatto già versati (non è il saldo 730)
                              </small>
                            </div>
                            <div className="finanze-detr-pill">
                              <span>Recupero extra saturando il FP</span>
                              <strong className="txt-credit">
                                +{formatEuro(calc.ottimizzazione.risparmioPotenzialeSaturandoFp)}
                              </strong>
                              <small className="finanze-pill-subnote">
                                Ulteriore IRPEF risparmiata versando il residuo
                              </small>
                            </div>
                          </div>
                        </div>
                      )}

                      {calc.ottimizzazione.strategiaConsigliata && (
                        <div className="finanze-advice-box">
                          <strong>Strategia consigliata</strong>
                          <p>{calc.ottimizzazione.strategiaConsigliata}</p>
                        </div>
                      )}

                      {calc.ottimizzazione.confrontoFpVsRiscatto && (
                        <div className="finanze-advice-box subtle">
                          <strong>Confronto Fondo Pensione vs Riscatto Laurea</strong>
                          <p>{calc.ottimizzazione.confrontoFpVsRiscatto}</p>
                        </div>
                      )}

                      {calc.ottimizzazione.azioniSuggerite.length > 0 && (
                        <div className="finanze-actions-grid">
                          {calc.ottimizzazione.azioniSuggerite.map((az, idx) => (
                            <div key={idx} className="finanze-action-card">
                              <div className="finanze-action-card-head">
                                <strong>{az.titolo}</strong>
                                {az.risparmioStimato !== undefined && az.risparmioStimato > 0 && (
                                  <span className="finanze-esito-pill credit">
                                    Recuperi {formatEuro(az.risparmioStimato)}
                                  </span>
                                )}
                              </div>
                              {az.importoSuggerito !== undefined && az.importoSuggerito > 0 && (
                                <div className="finanze-action-amount">
                                  Importo consigliato: {formatEuro(az.importoSuggerito)}
                                </div>
                              )}
                              <p>{az.spiegazione}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* REGOLE APPLICATE & CONTROLLI */}
                    {(calc.regoleApplicate.length > 0 || calc.controlliEMancanze.length > 0) && (
                      <section className="finanze-card">
                        <div className="finanze-card-head">
                          <div className="finanze-card-title">
                            <Scale size={20} className="finanze-card-icon" />
                            <div>
                              <h3>Regole applicate per il {calc.anno} e controlli</h3>
                              <p>Trasparenza completa sulle norme usate dall&apos;AI e su cosa verificare.</p>
                            </div>
                          </div>
                        </div>

                        {calc.regoleApplicate.length > 0 && (
                          <div className="finanze-rules-list">
                            {calc.regoleApplicate.map((r, idx) => (
                              <div key={idx} className="finanze-rule-item">
                                <span className="finanze-rule-tag">{r.ambito}</span>
                                <div className="finanze-rule-text">
                                  <span>{r.regola}</span>
                                  {r.riferimento && <small>{r.riferimento}</small>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {calc.controlliEMancanze.length > 0 && (
                          <div className="finanze-checklist-box">
                            <strong>Punti da verificare / possibili voci aggiuntive</strong>
                            <ul>
                              {calc.controlliEMancanze.map((item, idx) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </section>
                    )}
                  </>
                )
              )}
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {/* CONSULENTE AI: VERIFICA REGOLE & AUDIT COMPLETEZZA */}
          <section className="finanze-card finanze-audit-card">
            <div className="finanze-card-head">
              <div className="finanze-card-title">
                <ShieldCheck size={20} className="finanze-card-icon" />
                <div>
                  <h3>Verifica regole &amp; Controllo AI</h3>
                  <p>
                    Interroga l&apos;AI per rivedere le regole fiscali dell&apos;anno {activeProfile.anno}, controllare se stiamo dimenticando qualcosa o fare simulazioni personalizzate.
                  </p>
                </div>
              </div>
              {activeProfile.auditMessages.length > 0 && (
                <button
                  type="button"
                  className="finanze-pill-btn tonal"
                  onClick={() =>
                    updateActiveProfile((prev) => ({ ...prev, auditMessages: [] }))
                  }
                >
                  <Trash2 size={13} />
                  <span>Pulisci cronologia</span>
                </button>
              )}
            </div>

            <div className="finanze-audit-presets">
              <button
                type="button"
                className="finanze-preset-chip"
                disabled={auditLoading}
                onClick={() => void handleRunAudit('verifica_regole')}
              >
                <Scale size={14} />
                <span>Verifica regole fiscali {activeProfile.anno}</span>
              </button>
              <button
                type="button"
                className="finanze-preset-chip"
                disabled={auditLoading}
                onClick={() => void handleRunAudit('controlla_mancanze')}
              >
                <HelpCircle size={14} />
                <span>Controlla se stiamo considerando tutto</span>
              </button>
              <button
                type="button"
                className="finanze-preset-chip"
                disabled={auditLoading}
                onClick={() => void handleRunAudit('confronto_fp_riscatto')}
              >
                <PiggyBank size={14} />
                <span>Confronta Fondo Pensione vs Riscatto Laurea</span>
              </button>
            </div>

            <form
              className="finanze-audit-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunAudit(undefined, auditQuestion);
              }}
            >
              <input
                type="text"
                className="finanze-audit-input"
                placeholder={`Fai una domanda all'AI sul tuo ${activeProfile.anno} (es. "Se verso 2.500 € sul FP quanto recupero?")`}
                value={auditQuestion}
                disabled={auditLoading}
                onChange={(e) => setAuditQuestion(e.target.value)}
              />
              <button
                type="submit"
                className="finanze-pill-btn primary"
                disabled={auditLoading || !auditQuestion.trim()}
              >
                {auditLoading ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                <span>Chiedi</span>
              </button>
            </form>

            {auditError && (
              <div className="finanze-error-banner" role="alert">
                <AlertCircle size={16} />
                <p>{auditError}</p>
              </div>
            )}

            {activeProfile.auditMessages.length > 0 && (
              <div className="finanze-audit-thread">
                {[...activeProfile.auditMessages].reverse().map((msg) => (
                  <article key={msg.id} className="finanze-audit-item">
                    <div className="finanze-audit-q">
                      <Bot size={15} />
                      <strong>{msg.question}</strong>
                      <span className="finanze-audit-model">
                        {msg.provider} · {msg.model}
                      </span>
                    </div>
                    <SimpleMarkdownBlock text={msg.answer} />
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </section>
  );
};
