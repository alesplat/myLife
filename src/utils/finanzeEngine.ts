/**
 * Finanze engine — modello semplificato multi-anno per simulazione fiscale AI,
 * ottimizzazione Fondo Pensione / Riscatto Laurea e trasparenza completa su formule e regole.
 */

export type ContributionMode = 'percent' | 'amount';
export type RiscattoLaureaTipo = 'agevolato' | 'ordinario';

export const FINANZE_MONTH_NAMES = [
  'Gennaio',
  'Febbraio',
  'Marzo',
  'Aprile',
  'Maggio',
  'Giugno',
  'Luglio',
  'Agosto',
  'Settembre',
  'Ottobre',
  'Novembre',
  'Dicembre',
] as const;

export const FINANZE_MONTH_SHORT = [
  'Gen',
  'Feb',
  'Mar',
  'Apr',
  'Mag',
  'Giu',
  'Lug',
  'Ago',
  'Set',
  'Ott',
  'Nov',
  'Dic',
] as const;

export interface PensionContributionInput {
  mode: ContributionMode;
  /** Se mode === 'percent', es. 1.5 significa 1,5% della RAL; se 'amount', importo annuo in €. */
  value: number;
}

export interface FinanzeBreakdownItem {
  nome: string;
  segno: '+' | '-' | '=' | 'info';
  valore: number;
  dettaglio?: string;
}

export interface FinanzeTotalSection {
  titolo: string;
  totale: number;
  formulaTestuale: string;
  voci: FinanzeBreakdownItem[];
}

export interface FinanzeOptimizationAction {
  titolo: string;
  importoSuggerito?: number;
  risparmioStimato?: number;
  spiegazione: string;
}

export interface FinanzeRuleItem {
  ambito: string;
  regola: string;
  riferimento?: string;
}

export interface FinanzeAiCalculation {
  generatedAt: string;
  anno: number;
  provider: string;
  model: string;
  promptSnapshot: string;
  redditoComplessivoBase: FinanzeTotalSection;
  redditoComplessivoImponibile: FinanzeTotalSection;
  totaleDetrazioni: FinanzeTotalSection;
  irpefLorda: FinanzeTotalSection;
  irpefNetta: FinanzeTotalSection;
  ottimizzazione: {
    plafondFondoPensioneAnno: number;
    versatoFondoPensioneTotale: number;
    deducibileResiduoFondoPensione: number;
    aliquotaMarginaleEffettivaPct: number;
    risparmioFiscaleAttuale: number;
    risparmioPotenzialeSaturandoFp: number;
    strategiaConsigliata: string;
    confrontoFpVsRiscatto: string;
    azioniSuggerite: FinanzeOptimizationAction[];
  };
  regoleApplicate: FinanzeRuleItem[];
  controlliEMancanze: string[];
  rawMarkdownFallback?: string;
}

export interface FinanzeAiAuditMessage {
  id: string;
  createdAt: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
}

export type EmploymentInputMode = 'pdf' | 'manual';

export type ExtraIncomeCategory =
  | 'borsa_studio'
  | 'prestazione_occasionale'
  | 'affitto_ordinario'
  | 'seconda_cu'
  | 'altro';

export type ExtraIncomeAmountKind = 'lordo' | 'netto';
export type ExtraIncomeEntryMode = 'manual' | 'cu_pdf';

export interface ExtraIncomeItem {
  id: string;
  mode: ExtraIncomeEntryMode;
  categoria: ExtraIncomeCategory;
  descrizione: string;
  importo: number;
  tipoImporto: ExtraIncomeAmountKind;
  ritenutaIrpef: number;
  addizionaliTrattenute: number;
  giorniDetrazione: number | null;
  cuFileName?: string | null;
  cuExtractedAt?: string | null;
  cuNote?: string;
}

export const EXTRA_INCOME_CATEGORY_LABELS: Record<ExtraIncomeCategory, string> = {
  borsa_studio: 'Borsa di studio imponibile (assimilato dip.)',
  prestazione_occasionale: 'Prestazione occasionale',
  affitto_ordinario: 'Affitto ordinario (no cedolare secca)',
  seconda_cu: 'Seconda CU / altro lavoro dipendente',
  altro: 'Altro reddito imponibile IRPEF',
};

export function createEmptyExtraIncomeItem(
  mode: ExtraIncomeEntryMode = 'manual'
): ExtraIncomeItem {
  return {
    id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    mode,
    categoria: 'altro',
    descrizione: '',
    importo: 0,
    tipoImporto: 'lordo',
    ritenutaIrpef: 0,
    addizionaliTrattenute: 0,
    giorniDetrazione: null,
    cuFileName: null,
    cuExtractedAt: null,
    cuNote: '',
  };
}

export function sumExtraIncomes(items: ExtraIncomeItem[]): number {
  return items.reduce((acc, item) => acc + Math.max(0, Number.isFinite(item.importo) ? item.importo : 0), 0);
}

export function sumExtraIncomesIrpef(items: ExtraIncomeItem[]): number {
  return items.reduce(
    (acc, item) => acc + Math.max(0, Number.isFinite(item.ritenutaIrpef) ? item.ritenutaIrpef : 0),
    0
  );
}

export type FinanzeSimulationSnapshot = Omit<
  FinanzeYearProfile,
  'activeSimulationId' | 'simulations'
>;

export interface FinanzeSavedSimulation {
  id: string;
  name: string;
  updatedAt: string;
  snapshot: FinanzeSimulationSnapshot;
}

export interface FinanzeYearProfile {
  anno: number;
  /** ID della simulazione attualmente attiva per questo anno. */
  activeSimulationId: string;
  /** Elenco delle simulazioni salvate per questo anno (almeno 1 sempre presente). */
  simulations: FinanzeSavedSimulation[];
  /** Modalità di inserimento per la parte lavoro dipendente: lettura cedolini PDF oppure manuale. */
  employmentInputMode: EmploymentInputMode;
  /** Dati reali del lavoro dipendente estratti dai cedolini PDF (salvati e sincronizzati). */
  pdfEmploymentData: FinanzePdfExtractionResult | null;
  giorniLavoroDipendente: number;
  /** RAL annualizzata attiva in ciascuno dei 12 mesi (Gennaio..Dicembre). Inserisci 0 se non lavorato. */
  ralMensili: number[];
  fondoPensioneDipendente: PensionContributionInput;
  fondoPensioneAzienda: PensionContributionInput;
  /** Campi sempre manuali / fuori dal lavoro dipendente principale */
  fondoPensioneVolontario: number;
  riscattoLaureaImporto: number;
  riscattoLaureaTipo: RiscattoLaureaTipo;
  speseSanitarie: number;
  altreSpeseDetraibili19: number;
  detrazioniDirette730: number;
  /** Lista dinamica di altri redditi imponibili IRPEF (configurazione manuale oppure lettura CU PDF). */
  altriRedditiItems: ExtraIncomeItem[];
  /** Somma sincronizzata di altriRedditiItems (mantenuta per compatibilità export/sync). */
  altriRedditiImponibiliIrpef: number;
  /** Opzioni facoltative per affinare il calcolo (con default realistici italiani) */
  aliquotaInpsDipendente: number;
  primaOccupazionePost2007: boolean;
  addizionaleRegionalePct: number | null;
  addizionaleComunalePct: number | null;
  noteAggiuntive: string;
  lastCalculation: FinanzeAiCalculation | null;
  auditMessages: FinanzeAiAuditMessage[];
}

export interface FinanzeWorkbookData {
  version: 2;
  updatedAt: string;
  activeYear: number;
  years: Record<string, FinanzeYearProfile>;
}

export interface RalPeriod {
  fromMonth: string;
  toMonth: string;
  months: number;
  ral: number;
  quotaAnnua: number;
}

export interface FinanzeInputSummary {
  sourceMode: EmploymentInputMode;
  hasPdfData: boolean;
  ralAnnuaEffettiva: number;
  imponibileFiscalePdfEuro: number | null;
  irpefTrattenutaPdfEuro: number | null;
  mesiLavorati: number;
  ralPeriodi: RalPeriod[];
  inpsStimatoEuro: number;
  redditoBaseStimatoEuro: number;
  fpDipendenteEuro: number;
  fpAziendaEuro: number;
  fpVolontarioEuro: number;
  fpTotaleVersatoEuro: number;
  altriRedditiTotaleEuro: number;
  altriRedditiRitenuteIrpefEuro: number;
}

const DEFAULT_YEAR = 2026;
const DEFAULT_RAL = 36000;
const DEFAULT_SIM_ID = 'sim_default';

function createDefaultSimulationSnapshot(anno: number = DEFAULT_YEAR): FinanzeSimulationSnapshot {
  return {
    anno,
    employmentInputMode: 'manual',
    pdfEmploymentData: null,
    giorniLavoroDipendente: 365,
    ralMensili: Array.from({ length: 12 }, () => DEFAULT_RAL),
    fondoPensioneDipendente: { mode: 'percent', value: 1 },
    fondoPensioneAzienda: { mode: 'percent', value: 2 },
    fondoPensioneVolontario: 0,
    riscattoLaureaImporto: 0,
    riscattoLaureaTipo: 'agevolato',
    speseSanitarie: 0,
    altreSpeseDetraibili19: 0,
    detrazioniDirette730: 0,
    altriRedditiItems: [],
    altriRedditiImponibiliIrpef: 0,
    aliquotaInpsDipendente: 9.19,
    primaOccupazionePost2007: false,
    addizionaleRegionalePct: null,
    addizionaleComunalePct: null,
    noteAggiuntive: '',
    lastCalculation: null,
    auditMessages: [],
  };
}

export function extractSimulationSnapshot(
  profile: FinanzeYearProfile | FinanzeSimulationSnapshot
): FinanzeSimulationSnapshot {
  const { activeSimulationId: _a, simulations: _s, ...rest } = profile as FinanzeYearProfile;
  void _a;
  void _s;
  return {
    ...rest,
    ralMensili: [...rest.ralMensili],
    fondoPensioneDipendente: { ...rest.fondoPensioneDipendente },
    fondoPensioneAzienda: { ...rest.fondoPensioneAzienda },
    altriRedditiItems: (rest.altriRedditiItems ?? []).map((it) => ({ ...it })),
    auditMessages: [...(rest.auditMessages ?? [])],
  };
}

export function createDefaultYearProfile(anno: number = DEFAULT_YEAR): FinanzeYearProfile {
  const snap = createDefaultSimulationSnapshot(anno);
  return {
    ...snap,
    activeSimulationId: DEFAULT_SIM_ID,
    simulations: [
      {
        id: DEFAULT_SIM_ID,
        name: 'Simulazione 1',
        updatedAt: '',
        snapshot: extractSimulationSnapshot(snap),
      },
    ],
  };
}

export function createDefaultFinanzeData(): FinanzeWorkbookData {
  const profile = createDefaultYearProfile(DEFAULT_YEAR);
  return {
    version: 2,
    updatedAt: '',
    activeYear: DEFAULT_YEAR,
    years: {
      [String(DEFAULT_YEAR)]: profile,
    },
  };
}

function finiteNumber(raw: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseItalianNumber(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Parsing flessibile per numeri in formato italiano ("1.234,56 €") o inglese ("1234.56"). */
export function parseItalianNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw.replace(/[€%\s\u00a0]/g, '').trim();
  if (!cleaned) return NaN;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && hasDot) {
    // Decide which is decimal separator by last occurrence
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    // If multiple dots (e.g. 1.000.000) treat as thousands separator
    if ((cleaned.match(/\./g) || []).length > 1) {
      normalized = cleaned.replace(/\./g, '');
    }
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function normalizeContribution(
  raw: unknown,
  fallback: PensionContributionInput
): PensionContributionInput {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Partial<PensionContributionInput>;
  const mode: ContributionMode = obj.mode === 'amount' ? 'amount' : 'percent';
  const max = mode === 'percent' ? 100 : 1_000_000;
  return {
    mode,
    value: finiteNumber(obj.value, fallback.value, 0, max),
  };
}

function normalizeTotalSection(raw: unknown, fallbackTitle: string): FinanzeTotalSection {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawVoci = Array.isArray(obj.voci) ? obj.voci : [];
  const voci: FinanzeBreakdownItem[] = rawVoci
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v) => {
      const segnoRaw = String(v.segno || '+').trim();
      const segno: FinanzeBreakdownItem['segno'] =
        segnoRaw === '-' || segnoRaw === '−'
          ? '-'
          : segnoRaw === '='
            ? '='
            : segnoRaw === 'info'
              ? 'info'
              : '+';
      return {
        nome: String(v.nome || 'Voce').trim(),
        segno,
        valore: finiteNumber(v.valore, 0),
        ...(typeof v.dettaglio === 'string' && v.dettaglio.trim()
          ? { dettaglio: v.dettaglio.trim() }
          : {}),
      };
    });
  return {
    titolo: typeof obj.titolo === 'string' && obj.titolo.trim() ? obj.titolo.trim() : fallbackTitle,
    totale: finiteNumber(obj.totale, 0),
    formulaTestuale:
      typeof obj.formulaTestuale === 'string' ? obj.formulaTestuale.trim() : '',
    voci,
  };
}

function normalizeAiCalculation(raw: unknown): FinanzeAiCalculation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.generatedAt || typeof obj.generatedAt !== 'string') return null;
  const ottRaw =
    obj.ottimizzazione && typeof obj.ottimizzazione === 'object'
      ? (obj.ottimizzazione as Record<string, unknown>)
      : {};
  const rawAzioni = Array.isArray(ottRaw.azioniSuggerite) ? ottRaw.azioniSuggerite : [];
  const azioniSuggerite: FinanzeOptimizationAction[] = rawAzioni
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      titolo: String(a.titolo || 'Azione suggerita').trim(),
      ...(Number.isFinite(parseItalianNumber(a.importoSuggerito))
        ? { importoSuggerito: parseItalianNumber(a.importoSuggerito) }
        : {}),
      ...(Number.isFinite(parseItalianNumber(a.risparmioStimato))
        ? { risparmioStimato: parseItalianNumber(a.risparmioStimato) }
        : {}),
      spiegazione: String(a.spiegazione || '').trim(),
    }))
    .filter((a) => a.titolo || a.spiegazione);

  const rawRegole = Array.isArray(obj.regoleApplicate) ? obj.regoleApplicate : [];
  const regoleApplicate: FinanzeRuleItem[] = rawRegole
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r) => ({
      ambito: String(r.ambito || 'Normativa').trim(),
      regola: String(r.regola || '').trim(),
      ...(typeof r.riferimento === 'string' && r.riferimento.trim()
        ? { riferimento: r.riferimento.trim() }
        : {}),
    }))
    .filter((r) => r.regola);

  const rawControlli = Array.isArray(obj.controlliEMancanze) ? obj.controlliEMancanze : [];
  const controlliEMancanze = rawControlli
    .map((c) => (typeof c === 'string' ? c.trim() : ''))
    .filter(Boolean);

  return {
    generatedAt: obj.generatedAt,
    anno: Math.round(finiteNumber(obj.anno, DEFAULT_YEAR, 2000, 2100)),
    provider: typeof obj.provider === 'string' ? obj.provider : '',
    model: typeof obj.model === 'string' ? obj.model : '',
    promptSnapshot: typeof obj.promptSnapshot === 'string' ? obj.promptSnapshot : '',
    redditoComplessivoBase: normalizeTotalSection(
      obj.redditoComplessivoBase,
      'Reddito complessivo annuo base'
    ),
    redditoComplessivoImponibile: normalizeTotalSection(
      obj.redditoComplessivoImponibile,
      'Reddito complessivo imponibile'
    ),
    totaleDetrazioni: normalizeTotalSection(obj.totaleDetrazioni, 'Totale detrazioni'),
    irpefLorda: normalizeTotalSection(obj.irpefLorda, 'IRPEF lorda'),
    irpefNetta: normalizeTotalSection(obj.irpefNetta, 'IRPEF netta'),
    ottimizzazione: {
      plafondFondoPensioneAnno: finiteNumber(ottRaw.plafondFondoPensioneAnno, 0, 0),
      versatoFondoPensioneTotale: finiteNumber(ottRaw.versatoFondoPensioneTotale, 0, 0),
      deducibileResiduoFondoPensione: finiteNumber(ottRaw.deducibileResiduoFondoPensione, 0, 0),
      aliquotaMarginaleEffettivaPct: finiteNumber(ottRaw.aliquotaMarginaleEffettivaPct, 0, 0, 100),
      risparmioFiscaleAttuale: finiteNumber(ottRaw.risparmioFiscaleAttuale, 0),
      risparmioPotenzialeSaturandoFp: finiteNumber(ottRaw.risparmioPotenzialeSaturandoFp, 0, 0),
      strategiaConsigliata:
        typeof ottRaw.strategiaConsigliata === 'string' ? ottRaw.strategiaConsigliata.trim() : '',
      confrontoFpVsRiscatto:
        typeof ottRaw.confrontoFpVsRiscatto === 'string'
          ? ottRaw.confrontoFpVsRiscatto.trim()
          : '',
      azioniSuggerite,
    },
    regoleApplicate,
    controlliEMancanze,
    ...(typeof obj.rawMarkdownFallback === 'string' && obj.rawMarkdownFallback.trim()
      ? { rawMarkdownFallback: obj.rawMarkdownFallback.trim() }
      : {}),
  };
}

function normalizeSimulationSnapshot(
  raw: unknown,
  fallbackYear: number
): FinanzeSimulationSnapshot {
  const base = createDefaultSimulationSnapshot(fallbackYear);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<FinanzeSimulationSnapshot>;
  const anno = Math.round(finiteNumber(obj.anno, fallbackYear, 2000, 2100));
  const ralMensili = Array.from({ length: 12 }, (_, idx) =>
    finiteNumber(
      Array.isArray(obj.ralMensili) ? obj.ralMensili[idx] : undefined,
      base.ralMensili[idx],
      0,
      10_000_000
    )
  );
  const rawAudits = Array.isArray(obj.auditMessages) ? obj.auditMessages : [];
  const auditMessages: FinanzeAiAuditMessage[] = rawAudits
    .filter((m): m is FinanzeAiAuditMessage => Boolean(m && typeof m === 'object' && m.answer))
    .slice(-15)
    .map((m) => ({
      id: typeof m.id === 'string' && m.id ? m.id : `msg_${Date.now()}`,
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
      question: typeof m.question === 'string' ? m.question : '',
      answer: typeof m.answer === 'string' ? m.answer : '',
      provider: typeof m.provider === 'string' ? m.provider : '',
      model: typeof m.model === 'string' ? m.model : '',
    }));

  const validCategories: ExtraIncomeCategory[] = [
    'borsa_studio',
    'prestazione_occasionale',
    'affitto_ordinario',
    'seconda_cu',
    'altro',
  ];
  const rawLegacyOther = finiteNumber(obj.altriRedditiImponibiliIrpef, 0, 0, 10_000_000);
  let altriRedditiItems: ExtraIncomeItem[] = [];
  if (Array.isArray(obj.altriRedditiItems)) {
    altriRedditiItems = (obj.altriRedditiItems as unknown[])
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .slice(0, 30)
      .map((it, idx) => {
        const cat = validCategories.includes(it.categoria as ExtraIncomeCategory)
          ? (it.categoria as ExtraIncomeCategory)
          : 'altro';
        return {
          id: typeof it.id === 'string' && it.id ? it.id : `inc_norm_${idx}_${anno}`,
          mode: it.mode === 'cu_pdf' ? 'cu_pdf' : 'manual',
          categoria: cat,
          descrizione: typeof it.descrizione === 'string' ? it.descrizione.slice(0, 160) : '',
          importo: finiteNumber(it.importo, 0, 0, 10_000_000),
          tipoImporto: it.tipoImporto === 'netto' ? 'netto' : 'lordo',
          ritenutaIrpef: finiteNumber(it.ritenutaIrpef, 0, 0, 10_000_000),
          addizionaliTrattenute: finiteNumber(it.addizionaliTrattenute, 0, 0, 1_000_000),
          giorniDetrazione:
            it.giorniDetrazione === null || it.giorniDetrazione === undefined
              ? null
              : Math.round(finiteNumber(it.giorniDetrazione, 0, 0, 366)),
          cuFileName: typeof it.cuFileName === 'string' && it.cuFileName ? it.cuFileName : null,
          cuExtractedAt:
            typeof it.cuExtractedAt === 'string' && it.cuExtractedAt ? it.cuExtractedAt : null,
          cuNote: typeof it.cuNote === 'string' ? it.cuNote.slice(0, 300) : '',
        };
      });
  } else if (rawLegacyOther > 0) {
    altriRedditiItems = [
      {
        id: `inc_legacy_${anno}`,
        mode: 'manual',
        categoria: 'altro',
        descrizione: 'Altri redditi imponibili IRPEF',
        importo: rawLegacyOther,
        tipoImporto: 'lordo',
        ritenutaIrpef: 0,
        addizionaliTrattenute: 0,
        giorniDetrazione: null,
        cuFileName: null,
        cuExtractedAt: null,
        cuNote: '',
      },
    ];
  }
  const syncedAltriRedditiTotale =
    altriRedditiItems.length > 0 ? sumExtraIncomes(altriRedditiItems) : rawLegacyOther;

  return {
    anno,
    employmentInputMode: obj.employmentInputMode === 'pdf' ? 'pdf' : 'manual',
    pdfEmploymentData: normalizePdfExtraction(obj.pdfEmploymentData),
    giorniLavoroDipendente: Math.round(
      finiteNumber(obj.giorniLavoroDipendente, base.giorniLavoroDipendente, 0, 366)
    ),
    ralMensili,
    fondoPensioneDipendente: normalizeContribution(
      obj.fondoPensioneDipendente,
      base.fondoPensioneDipendente
    ),
    fondoPensioneAzienda: normalizeContribution(obj.fondoPensioneAzienda, base.fondoPensioneAzienda),
    fondoPensioneVolontario: finiteNumber(obj.fondoPensioneVolontario, 0, 0, 1_000_000),
    riscattoLaureaImporto: finiteNumber(obj.riscattoLaureaImporto, 0, 0, 1_000_000),
    riscattoLaureaTipo: obj.riscattoLaureaTipo === 'ordinario' ? 'ordinario' : 'agevolato',
    speseSanitarie: finiteNumber(obj.speseSanitarie, 0, 0, 1_000_000),
    altreSpeseDetraibili19: finiteNumber(obj.altreSpeseDetraibili19, 0, 0, 1_000_000),
    detrazioniDirette730: finiteNumber(obj.detrazioniDirette730, 0, 0, 1_000_000),
    altriRedditiItems,
    altriRedditiImponibiliIrpef: syncedAltriRedditiTotale,
    aliquotaInpsDipendente: finiteNumber(obj.aliquotaInpsDipendente, 9.19, 0, 35),
    primaOccupazionePost2007: obj.primaOccupazionePost2007 === true,
    addizionaleRegionalePct:
      obj.addizionaleRegionalePct === null || obj.addizionaleRegionalePct === undefined
        ? null
        : finiteNumber(obj.addizionaleRegionalePct, 0, 0, 10),
    addizionaleComunalePct:
      obj.addizionaleComunalePct === null || obj.addizionaleComunalePct === undefined
        ? null
        : finiteNumber(obj.addizionaleComunalePct, 0, 0, 5),
    noteAggiuntive: typeof obj.noteAggiuntive === 'string' ? obj.noteAggiuntive.slice(0, 1000) : '',
    lastCalculation: normalizeAiCalculation(obj.lastCalculation),
    auditMessages,
  };
}

function normalizeYearProfile(raw: unknown, fallbackYear: number): FinanzeYearProfile {
  const base = createDefaultYearProfile(fallbackYear);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<FinanzeYearProfile>;
  const topSnap = normalizeSimulationSnapshot(obj, fallbackYear);
  const anno = topSnap.anno;

  let simulations: FinanzeSavedSimulation[] = [];
  if (Array.isArray(obj.simulations) && obj.simulations.length > 0) {
    const seenIds = new Set<string>();
    simulations = (obj.simulations as unknown[])
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .slice(0, 30)
      .map((s, idx) => {
        const rawId = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sim_${idx + 1}`;
        const id = seenIds.has(rawId) ? `${rawId}_${idx + 1}` : rawId;
        seenIds.add(id);
        const name =
          typeof s.name === 'string' && s.name.trim()
            ? s.name.trim().slice(0, 60)
            : `Simulazione ${idx + 1}`;
        const updatedAt = typeof s.updatedAt === 'string' ? s.updatedAt : '';
        const snap = normalizeSimulationSnapshot(s.snapshot ?? s, anno);
        snap.anno = anno;
        return { id, name, updatedAt, snapshot: snap };
      });
  }

  if (simulations.length === 0) {
    simulations = [
      {
        id: DEFAULT_SIM_ID,
        name: 'Simulazione 1',
        updatedAt: topSnap.lastCalculation?.generatedAt ?? '',
        snapshot: extractSimulationSnapshot(topSnap),
      },
    ];
  }

  const requestedActiveId =
    typeof obj.activeSimulationId === 'string' && obj.activeSimulationId.trim()
      ? obj.activeSimulationId.trim()
      : simulations[0].id;
  const activeSim = simulations.find((s) => s.id === requestedActiveId) ?? simulations[0];

  // Mantieni sincronizzata la simulazione attiva con i campi di primo livello
  const syncedSims = simulations.map((s) =>
    s.id === activeSim.id
      ? { ...s, snapshot: extractSimulationSnapshot(topSnap) }
      : s
  );

  return {
    ...topSnap,
    activeSimulationId: activeSim.id,
    simulations: syncedSims,
  };
}

/** Mantiene aggiornato lo snapshot della simulazione attiva dentro `profile.simulations`. */
export function syncActiveSimulationInProfile(profile: FinanzeYearProfile): FinanzeYearProfile {
  const snap = extractSimulationSnapshot(profile);
  const now = new Date().toISOString();
  const list = Array.isArray(profile.simulations) && profile.simulations.length > 0
    ? profile.simulations
    : [
        {
          id: profile.activeSimulationId || DEFAULT_SIM_ID,
          name: 'Simulazione 1',
          updatedAt: now,
          snapshot: snap,
        },
      ];
  const hasActive = list.some((s) => s.id === profile.activeSimulationId);
  const activeId = hasActive ? profile.activeSimulationId : list[0].id;
  const nextSims = list.map((s) =>
    s.id === activeId ? { ...s, updatedAt: now, snapshot: snap } : s
  );
  return {
    ...profile,
    activeSimulationId: activeId,
    simulations: nextSims,
  };
}

/** Crea una nuova simulazione (copiando l'attuale oppure vuota) per l'anno e la attiva subito. */
export function createSimulationInProfile(
  profile: FinanzeYearProfile,
  opts: { name?: string; mode: 'clone' | 'empty' }
): FinanzeYearProfile {
  const synced = syncActiveSimulationInProfile(profile);
  const now = new Date().toISOString();
  const nextIndex = synced.simulations.length + 1;
  const cleanName = (opts.name ?? '').trim().slice(0, 60) || `Simulazione ${nextIndex}`;
  const newId = `sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const newSnapshot: FinanzeSimulationSnapshot =
    opts.mode === 'empty'
      ? createDefaultSimulationSnapshot(synced.anno)
      : {
          ...extractSimulationSnapshot(synced),
          // Nella copia manteniamo tutti gli input (PDF inclusi!) ma azzeriamo l'output AI precedente per evitare confusione
          lastCalculation: null,
          auditMessages: [],
        };

  const newSim: FinanzeSavedSimulation = {
    id: newId,
    name: cleanName,
    updatedAt: now,
    snapshot: extractSimulationSnapshot(newSnapshot),
  };

  return {
    ...newSnapshot,
    activeSimulationId: newId,
    simulations: [...synced.simulations, newSim],
  };
}

/** Seleziona una simulazione salvata per l'anno corrente, salvando prima lo stato della precedente. */
export function selectSimulationInProfile(
  profile: FinanzeYearProfile,
  simId: string
): FinanzeYearProfile {
  if (profile.activeSimulationId === simId) return profile;
  const synced = syncActiveSimulationInProfile(profile);
  const target = synced.simulations.find((s) => s.id === simId);
  if (!target) return synced;
  const loadedSnap = extractSimulationSnapshot(target.snapshot);
  loadedSnap.anno = synced.anno;
  return {
    ...loadedSnap,
    activeSimulationId: target.id,
    simulations: synced.simulations,
  };
}

/** Rinomina una simulazione salvata. */
export function renameSimulationInProfile(
  profile: FinanzeYearProfile,
  simId: string,
  newName: string
): FinanzeYearProfile {
  const trimmed = newName.trim().slice(0, 60);
  if (!trimmed) return profile;
  const synced = syncActiveSimulationInProfile(profile);
  return {
    ...synced,
    simulations: synced.simulations.map((s) =>
      s.id === simId ? { ...s, name: trimmed, updatedAt: new Date().toISOString() } : s
    ),
  };
}

/** Elimina una simulazione dall'anno (mantenendone sempre almeno una). */
export function deleteSimulationFromProfile(
  profile: FinanzeYearProfile,
  simId: string
): FinanzeYearProfile {
  const synced = syncActiveSimulationInProfile(profile);
  if (synced.simulations.length <= 1) return synced;
  const remaining = synced.simulations.filter((s) => s.id !== simId);
  if (remaining.length === synced.simulations.length) return synced;

  if (synced.activeSimulationId === simId) {
    const nextActive = remaining[0];
    const loadedSnap = extractSimulationSnapshot(nextActive.snapshot);
    loadedSnap.anno = synced.anno;
    return {
      ...loadedSnap,
      activeSimulationId: nextActive.id,
      simulations: remaining,
    };
  }

  return {
    ...synced,
    simulations: remaining,
  };
}

/** Elimina un anno dal workbook (mantenendo sempre almeno un anno attivo). */
export function deleteYearFromWorkbook(
  data: FinanzeWorkbookData,
  yearToDelete: number
): FinanzeWorkbookData {
  const yearKeys = Object.keys(data.years);
  if (yearKeys.length <= 1) return data;
  const delKey = String(yearToDelete);
  if (!data.years[delKey]) return data;

  const nextYears: Record<string, FinanzeYearProfile> = {};
  for (const [k, v] of Object.entries(data.years)) {
    if (k !== delKey) nextYears[k] = v;
  }
  const remainingNums = Object.keys(nextYears)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a);
  const nextActiveYear =
    data.activeYear === yearToDelete ? (remainingNums[0] ?? DEFAULT_YEAR) : data.activeYear;

  return {
    ...data,
    activeYear: nextActiveYear,
    years: nextYears,
  };
}

/**
 * Normalizza dati salvati in localStorage / Drive, migrando in modo trasparente
 * anche eventuali dati v1 dal vecchio foglio Excel.
 */
export function normalizeFinanzeData(raw: unknown): FinanzeWorkbookData {
  const base = createDefaultFinanzeData();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  if (obj.version === 2 && obj.years && typeof obj.years === 'object') {
    const years: Record<string, FinanzeYearProfile> = {};
    for (const [k, val] of Object.entries(obj.years as Record<string, unknown>)) {
      const yrNum = Math.round(finiteNumber(Number(k), DEFAULT_YEAR, 2000, 2100));
      years[String(yrNum)] = normalizeYearProfile(val, yrNum);
    }
    const keys = Object.keys(years);
    if (keys.length === 0) {
      years[String(DEFAULT_YEAR)] = createDefaultYearProfile(DEFAULT_YEAR);
    }
    const requestedActive = Math.round(finiteNumber(obj.activeYear, DEFAULT_YEAR, 2000, 2100));
    const activeYear = years[String(requestedActive)]
      ? requestedActive
      : Number(Object.keys(years).sort((a, b) => Number(b) - Number(a))[0]);
    return {
      version: 2,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
      activeYear,
      years,
    };
  }

  // Migrazione sicura da v1 (se presente su dispositivi aggiornati)
  const v1Inputs =
    obj.inputs && typeof obj.inputs === 'object' ? (obj.inputs as Record<string, unknown>) : null;
  if (v1Inputs) {
    const migrated = createDefaultYearProfile(DEFAULT_YEAR);
    migrated.fondoPensioneVolontario = finiteNumber(v1Inputs.versamentoVolontarioFp, 0, 0);
    migrated.riscattoLaureaImporto = finiteNumber(v1Inputs.riscattoLaureaImporto, 0, 0);
    migrated.riscattoLaureaTipo =
      v1Inputs.tipologiaRiscattoLaurea === 'Ordinario (Deducibile)' ? 'ordinario' : 'agevolato';
    migrated.speseSanitarie = finiteNumber(v1Inputs.speseMediche, 0, 0);
    migrated.altreSpeseDetraibili19 = finiteNumber(v1Inputs.altreSpeseDetraibili19, 0, 0);
    migrated.detrazioniDirette730 = finiteNumber(v1Inputs.detrazioniDirette730, 0, 0);
    migrated.altriRedditiImponibiliIrpef = finiteNumber(v1Inputs.altriRedditiImponibili, 0, 0);
    migrated.primaOccupazionePost2007 = v1Inputs.extraDeducibilitaGiovani === 'SI';
    return {
      version: 2,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
      activeYear: DEFAULT_YEAR,
      years: { [String(DEFAULT_YEAR)]: migrated },
    };
  }

  return base;
}

/** Raggruppa mesi consecutivi con la stessa RAL per sintesi leggibili nell'UI e nel prompt AI. */
export function groupRalPeriods(ralMensili: number[]): RalPeriod[] {
  const periods: RalPeriod[] = [];
  for (let i = 0; i < 12; i++) {
    const ral = Math.max(0, Number.isFinite(ralMensili[i]) ? ralMensili[i] : 0);
    const prev = periods[periods.length - 1];
    if (prev && Math.abs(prev.ral - ral) < 0.01) {
      prev.toMonth = FINANZE_MONTH_SHORT[i];
      prev.months += 1;
      prev.quotaAnnua = (prev.ral * prev.months) / 12;
    } else {
      periods.push({
        fromMonth: FINANZE_MONTH_SHORT[i],
        toMonth: FINANZE_MONTH_SHORT[i],
        months: 1,
        ral,
        quotaAnnua: ral / 12,
      });
    }
  }
  return periods;
}

/** Riepilogo istantaneo degli input (calcolato lato client in 0 ms in base alla modalità PDF o Manuale). */
export function computeInputSummary(profile: FinanzeYearProfile): FinanzeInputSummary {
  const isPdfMode = profile.employmentInputMode === 'pdf';
  const pdf = isPdfMode ? profile.pdfEmploymentData : null;
  const hasPdfData = Boolean(pdf);

  let ralAnnuaEffettiva = 0;
  let mesiLavorati = 0;
  let ralPeriodi: RalPeriod[] = [];

  if (isPdfMode) {
    if (pdf) {
      const detectedMonths = pdf.ralMensili.filter((v): v is number => v !== null && v > 0);
      if (pdf.ralAnnuaLorda !== null && pdf.ralAnnuaLorda > 0) {
        ralAnnuaEffettiva = pdf.ralAnnuaLorda;
        mesiLavorati = detectedMonths.length || pdf.mesiRilevati.length || 12;
      } else if (detectedMonths.length > 0) {
        const normalizedMonths = pdf.ralMensili.map((v) => v ?? 0);
        ralPeriodi = groupRalPeriods(normalizedMonths);
        for (const v of normalizedMonths) {
          ralAnnuaEffettiva += v / 12;
          if (v > 0) mesiLavorati += 1;
        }
      }
    }
  } else {
    ralPeriodi = groupRalPeriods(profile.ralMensili);
    for (let i = 0; i < 12; i++) {
      const val = Math.max(0, Number.isFinite(profile.ralMensili[i]) ? profile.ralMensili[i] : 0);
      ralAnnuaEffettiva += val / 12;
      if (val > 0) mesiLavorati += 1;
    }
  }

  const zeroContribution: PensionContributionInput = { mode: 'amount', value: 0 };
  const fpDipSource = isPdfMode
    ? (pdf?.fondoPensioneDipendente ?? zeroContribution)
    : profile.fondoPensioneDipendente;
  const fpAzSource = isPdfMode
    ? (pdf?.fondoPensioneAzienda ?? zeroContribution)
    : profile.fondoPensioneAzienda;

  const fpDipendenteEuro =
    fpDipSource.mode === 'percent'
      ? ralAnnuaEffettiva * (fpDipSource.value / 100)
      : fpDipSource.value;

  const fpAziendaEuro =
    fpAzSource.mode === 'percent'
      ? ralAnnuaEffettiva * (fpAzSource.value / 100)
      : fpAzSource.value;

  const fpVolontarioEuro = Math.max(0, profile.fondoPensioneVolontario);
  const fpTotaleVersatoEuro = fpDipendenteEuro + fpAziendaEuro + fpVolontarioEuro;
  const inpsStimatoEuro = isPdfMode
    ? pdf?.contributiInpsDipendente !== null && pdf?.contributiInpsDipendente !== undefined
      ? pdf.contributiInpsDipendente
      : pdf
        ? ralAnnuaEffettiva * ((pdf.aliquotaInpsDipendente ?? profile.aliquotaInpsDipendente) / 100)
        : 0
    : ralAnnuaEffettiva * (profile.aliquotaInpsDipendente / 100);
  const redditoBaseDipendente = isPdfMode
    ? pdf?.imponibileFiscaleDipendente !== null && pdf?.imponibileFiscaleDipendente !== undefined
      ? pdf.imponibileFiscaleDipendente
      : pdf
        ? Math.max(0, ralAnnuaEffettiva - inpsStimatoEuro)
        : 0
    : Math.max(0, ralAnnuaEffettiva - inpsStimatoEuro);
  const altriRedditiTotaleEuro =
    profile.altriRedditiItems && profile.altriRedditiItems.length > 0
      ? sumExtraIncomes(profile.altriRedditiItems)
      : Math.max(0, profile.altriRedditiImponibiliIrpef);
  const altriRedditiRitenuteIrpefEuro =
    profile.altriRedditiItems && profile.altriRedditiItems.length > 0
      ? sumExtraIncomesIrpef(profile.altriRedditiItems)
      : 0;
  const redditoBaseStimatoEuro = redditoBaseDipendente + altriRedditiTotaleEuro;

  return {
    sourceMode: profile.employmentInputMode,
    hasPdfData,
    ralAnnuaEffettiva,
    imponibileFiscalePdfEuro: pdf?.imponibileFiscaleDipendente ?? null,
    irpefTrattenutaPdfEuro: pdf?.irpefTrattenutaCedolini ?? null,
    mesiLavorati,
    ralPeriodi,
    inpsStimatoEuro,
    redditoBaseStimatoEuro,
    fpDipendenteEuro,
    fpAziendaEuro,
    fpVolontarioEuro,
    fpTotaleVersatoEuro,
    altriRedditiTotaleEuro,
    altriRedditiRitenuteIrpefEuro,
  };
}

export function formatEuro(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return (
    new Intl.NumberFormat('it-IT', {
      useGrouping: 'always',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    } as unknown as Intl.NumberFormatOptions).format(safe) + ' €'
  );
}

export function formatSignedEuro(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const prefix = safe > 0 ? '+' : '';
  return prefix + formatEuro(safe);
}

export function formatPercent(valuePct: number): string {
  const safe = Number.isFinite(valuePct) ? valuePct : 0;
  return (
    new Intl.NumberFormat('it-IT', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe) + '%'
  );
}

export interface BuildFinanzeCalculationPromptOptions {
  /**
   * Quando in modalità PDF e i file PDF originali dei cedolini sono presenti,
   * il Passaggio 2 fa rileggere TUTTI i dati del lavoro dipendente direttamente dai PDF
   * anziché inserire nel prompt la versione testuale codificata estratta al Passaggio 1.
   */
  directPayslipPdfNames?: string[];
  /**
   * Fallback testuale (solo per modelli senza allegati PDF nativi come Groq o file >14 MB):
   * contenuto estratto direttamente dalle pagine dei PDF caricati.
   */
  directPayslipPdfText?: string;
}

/** Costruisce il riepilogo testuale pulito dei dati utente da inserire in qualsiasi prompt AI. */
export function formatProfileDataForPrompt(
  profile: FinanzeYearProfile,
  options?: BuildFinanzeCalculationPromptOptions
): string {
  const s = computeInputSummary(profile);
  const isPdfMode = profile.employmentInputMode === 'pdf';
  const directPdfNames =
    isPdfMode && Array.isArray(options?.directPayslipPdfNames)
      ? options.directPayslipPdfNames.filter(Boolean)
      : [];
  const useDirectPayslipPdfs = directPdfNames.length > 0;
  const pdf = isPdfMode && !useDirectPayslipPdfs ? profile.pdfEmploymentData : null;
  const lines: string[] = [];

  lines.push(`- Anno fiscale di riferimento: ${profile.anno}`);

  if (useDirectPayslipPdfs) {
    lines.push(
      `- FONTE DATI LAVORO DIPENDENTE: leggi TUTTI i dati reali del lavoro dipendente direttamente dai file PDF dei cedolini allegati (${directPdfNames.join(', ')}).`
    );
    lines.push(
      `- ISTRUZIONE LETTURA CEDOLINI: rileggi direttamente dai PDF allegati anno, giorni di lavoro dipendente, imponibile fiscale IRPEF (progressivo annuo / conguaglio di Dicembre o somma dei cedolini), RAL/mensilità, contributi INPS a carico dipendente, versamenti al Fondo Pensione da busta paga (quota dipendente + quota azienda), IRPEF trattenuta, detrazioni lavoro dipendente ed eventuale ulteriore detrazione / bonus del taglio del cuneo fiscale già applicati o erogati in busta paga, addizionali regionali e comunali trattenute. Usa esclusivamente i valori reali letti direttamente dai cedolini PDF.`
    );
    if (options?.directPayslipPdfText && options.directPayslipPdfText.trim()) {
      lines.push('');
      lines.push(`CONTENUTO DEI CEDOLINI PDF (${directPdfNames.join(', ')}):`);
      lines.push(options.directPayslipPdfText.trim());
    }
  } else if (isPdfMode && !pdf) {
    lines.push(
      `- FONTE DATI LAVORO DIPENDENTE: cedolini PDF (nessun cedolino ancora caricato — carica i PDF al Passaggio 1)`
    );
  } else if (pdf) {
    lines.push(
      `- FONTE DATI LAVORO DIPENDENTE: estratti direttamente dai cedolini PDF caricati (${pdf.fileNames.join(', ')})`
    );
    lines.push(
      `- Giorni di lavoro da dipendente (da cedolini): ${pdf.giorniLavoroDipendente ?? profile.giorniLavoroDipendente} giorni`
    );
    if (pdf.mesiRilevati.length > 0) {
      lines.push(`- Mesi rilevati nei cedolini: ${pdf.mesiRilevati.join(', ')}`);
    }
    if (pdf.mensilitaRilevate) {
      lines.push(`- Mensilità contrattuali rilevate: ${pdf.mensilitaRilevate}`);
    }
    if (pdf.imponibileFiscaleDipendente !== null) {
      lines.push(
        `- Reddito / Imponibile fiscale da lavoro dipendente REALE (da cedolini/conguaglio): ${formatEuro(pdf.imponibileFiscaleDipendente)} (usa questo dato reale come base del reddito da lavoro dipendente, senza ristimare l'INPS dalla RAL)`
      );
    }
    if (pdf.ralAnnuaLorda !== null) {
      lines.push(`- RAL annua lorda rilevata dai cedolini: ${formatEuro(pdf.ralAnnuaLorda)}`);
    }
    const nonNullMonths = pdf.ralMensili
      .map((v, i) => (v !== null ? `${FINANZE_MONTH_SHORT[i]}: ${formatEuro(v)}` : null))
      .filter(Boolean);
    if (nonNullMonths.length > 0) {
      lines.push(`- RAL mensile estratta dai cedolini: ${nonNullMonths.join(', ')}`);
    }
    if (pdf.contributiInpsDipendente !== null) {
      lines.push(`- Contributi INPS a carico dipendente (reali da cedolini): ${formatEuro(pdf.contributiInpsDipendente)}`);
    } else if (pdf.aliquotaInpsDipendente !== null) {
      lines.push(`- Aliquota contributi INPS dipendente rilevata: ${pdf.aliquotaInpsDipendente}%`);
    }
    lines.push(`- Versamento dipendente al Fondo Pensione (da cedolini): ${formatEuro(s.fpDipendenteEuro)}`);
    lines.push(`- Versamento azienda al Fondo Pensione (da cedolini): ${formatEuro(s.fpAziendaEuro)}`);
    if (pdf.irpefTrattenutaCedolini !== null) {
      lines.push(`- IRPEF netta già trattenuta nei cedolini: ${formatEuro(pdf.irpefTrattenutaCedolini)}`);
    }
    if (pdf.detrazioniApplicateCedolini !== null) {
      lines.push(`- Detrazioni lavoro dipendente / art. 13 già applicate nei cedolini: ${formatEuro(pdf.detrazioniApplicateCedolini)}`);
    }
    if (pdf.detrazioniOneriCedolini !== null && pdf.detrazioniOneriCedolini > 0) {
      lines.push(`- Altre detrazioni per oneri già riconosciute dal sostituto in busta paga / conguaglio (es. 19% polizze/oneri in CU): ${formatEuro(pdf.detrazioniOneriCedolini)} (includile in "totaleDetrazioni" nel calcolo 730 per coerenza con l'IRPEF trattenuta)`);
    }
    if (pdf.bonusCuneoErogatoCedolini !== null && pdf.bonusCuneoErogatoCedolini > 0) {
      lines.push(`- Ulteriore detrazione / bonus cuneo già erogato come competenza in busta paga (non incluso in TOT. DETR.): ${formatEuro(pdf.bonusCuneoErogatoCedolini)}`);
    }
    if (pdf.addizionaleRegionaleTrattenuta !== null) {
      lines.push(`- Addizionale regionale già trattenuta nei cedolini: ${formatEuro(pdf.addizionaleRegionaleTrattenuta)}`);
    }
    if (pdf.addizionaleComunaleTrattenuta !== null) {
      lines.push(`- Addizionale comunale già trattenuta nei cedolini: ${formatEuro(pdf.addizionaleComunaleTrattenuta)}`);
    }
    if (pdf.sintesiEstrazione) {
      lines.push(`- Sintesi lettura cedolini: ${pdf.sintesiEstrazione}`);
    }
  } else {
    const ralPeriodsStr = s.ralPeriodi
      .map((p) =>
        p.fromMonth === p.toMonth
          ? `${p.fromMonth}: RAL ${formatEuro(p.ral)} (1 mese → quota ${formatEuro(p.quotaAnnua)})`
          : `${p.fromMonth}–${p.toMonth}: RAL ${formatEuro(p.ral)} (${p.months} mesi → quota ${formatEuro(p.quotaAnnua)})`
      )
      .join('; ');
    const ralMonthlyDetail = profile.ralMensili
      .map((v, i) => `${FINANZE_MONTH_SHORT[i]}: ${formatEuro(v)}`)
      .join(', ');
    const fpDipLabel =
      profile.fondoPensioneDipendente.mode === 'percent'
        ? `${profile.fondoPensioneDipendente.value}% della RAL (= ${formatEuro(s.fpDipendenteEuro)})`
        : `${formatEuro(s.fpDipendenteEuro)} (valore assoluto annuo)`;
    const fpAzLabel =
      profile.fondoPensioneAzienda.mode === 'percent'
        ? `${profile.fondoPensioneAzienda.value}% della RAL (= ${formatEuro(s.fpAziendaEuro)})`
        : `${formatEuro(s.fpAziendaEuro)} (valore assoluto annuo)`;

    lines.push(`- FONTE DATI LAVORO DIPENDENTE: inserimento manuale`);
    lines.push(`- Giorni di lavoro da dipendente: ${profile.giorniLavoroDipendente} giorni`);
    lines.push(`- RAL mensile (valore annualizzato attivo mese per mese): ${ralMonthlyDetail}`);
    lines.push(`- Sintesi periodi RAL: ${ralPeriodsStr}`);
    lines.push(
      `- RAL annua effettiva ponderata sui 12 mesi (Σ RAL_mese / 12): ${formatEuro(s.ralAnnuaEffettiva)} (${s.mesiLavorati} mesi con RAL > 0)`
    );
    lines.push(
      `- Aliquota contributi previdenziali INPS a carico dipendente: ${profile.aliquotaInpsDipendente}% (stima contributi INPS: ${formatEuro(s.inpsStimatoEuro)})`
    );
    lines.push(`- Versamento dipendente al Fondo Pensione: ${fpDipLabel}`);
    lines.push(`- Versamento azienda al Fondo Pensione: ${fpAzLabel}`);
  }

  // Campi sempre manuali (fuori dal reddito da lavoro dipendente)
  lines.push('');
  lines.push('ALTRI CAMPI FUORI DAL LAVORO DIPENDENTE (INSERITI MANUALMENTE):');
  lines.push(`- Versamento volontario extra al Fondo Pensione: ${formatEuro(s.fpVolontarioEuro)}`);
  if (useDirectPayslipPdfs) {
    lines.push(
      `- Totale versamenti al Fondo Pensione: somma le quote dipendente + azienda lette direttamente dai cedolini PDF allegati + il versamento volontario extra sopra indicato (${formatEuro(s.fpVolontarioEuro)})`
    );
  } else {
    lines.push(
      `- Totale versamenti al Fondo Pensione (dipendente + azienda + volontario): ${formatEuro(s.fpTotaleVersatoEuro)}`
    );
  }
  lines.push(
    `- Prima occupazione post-2007 (eventuale extra deducibilità giovani nei primi 20 anni): ${profile.primaOccupazionePost2007 ? 'SÌ' : 'NO'}`
  );
  lines.push(
    `- Versamento Riscatto Laurea: ${formatEuro(profile.riscattoLaureaImporto)} — Tipologia: ${profile.riscattoLaureaTipo === 'ordinario' ? 'Ordinario / Normale (onere deducibile dal reddito complessivo)' : 'Agevolato (verifica e applica la regola corretta per il ' + profile.anno + ')'}`
  );
  lines.push(`- Spese sanitarie annue sostenute: ${formatEuro(profile.speseSanitarie)}`);
  lines.push(`- Altre spese detraibili al 19%: ${formatEuro(profile.altreSpeseDetraibili19)}`);
  lines.push(
    `- Detrazioni dirette in 730 (es. affitto, ristrutturazioni, bonus edilizi): ${formatEuro(profile.detrazioniDirette730)}`
  );
  const extraItems = profile.altriRedditiItems ?? [];
  if (extraItems.length === 0) {
    lines.push(`- Altri redditi imponibili IRPEF: ${formatEuro(s.altriRedditiTotaleEuro)}`);
  } else {
    lines.push(
      `- Altri redditi imponibili IRPEF (${extraItems.length} ${extraItems.length === 1 ? 'voce' : 'voci'} — totale dichiarato: ${formatEuro(s.altriRedditiTotaleEuro)}, totale ritenute IRPEF già trattenute: ${formatEuro(s.altriRedditiRitenuteIrpefEuro)}):`
    );
    extraItems.forEach((item, idx) => {
      const catLabel = EXTRA_INCOME_CATEGORY_LABELS[item.categoria] ?? 'Altro reddito IRPEF';
      const title = item.descrizione.trim() ? `${catLabel} — "${item.descrizione.trim()}"` : catLabel;
      const sourceTag =
        item.mode === 'cu_pdf'
          ? item.cuFileName
            ? `da CU PDF: ${item.cuFileName}`
            : 'da CU PDF'
          : 'inserimento manuale';
      const kindTag =
        item.tipoImporto === 'netto'
          ? 'NETTO ricevuto (ricostruisci/considera il relativo lordo imponibile IRPEF, escludendo eventuale IRAP ente)'
          : 'LORDO imponibile IRPEF (esclusa eventuale IRAP ente)';
      const extraDetails: string[] = [
        `${formatEuro(item.importo)} [${kindTag}]`,
        `fonte: ${sourceTag}`,
      ];
      if (item.ritenutaIrpef > 0) {
        extraDetails.push(`IRPEF già trattenuta: ${formatEuro(item.ritenutaIrpef)}`);
      }
      if (item.addizionaliTrattenute > 0) {
        extraDetails.push(`addizionali già trattenute: ${formatEuro(item.addizionaliTrattenute)}`);
      }
      if (item.giorniDetrazione !== null && item.giorniDetrazione > 0) {
        extraDetails.push(`giorni CU: ${item.giorniDetrazione} (max 365 complessivi annui, non sommare oltre 365)`);
      }
      if (item.cuNote && item.cuNote.trim()) {
        extraDetails.push(`nota: ${item.cuNote.trim()}`);
      }
      lines.push(`  • Voce ${idx + 1} (${title}): ${extraDetails.join(' | ')}`);
    });
  }

  if (profile.addizionaleRegionalePct !== null) {
    lines.push(`- Addizionale regionale IRPEF indicata: ${profile.addizionaleRegionalePct}%`);
  }
  if (profile.addizionaleComunalePct !== null) {
    lines.push(`- Addizionale comunale IRPEF indicata: ${profile.addizionaleComunalePct}%`);
  }
  if (profile.noteAggiuntive.trim()) {
    lines.push(`- Note / contesto aggiuntivo dell'utente: ${profile.noteAggiuntive.trim()}`);
  }

  return lines.join('\n');
}

export function buildFinanzeCalculationPrompt(
  profile: FinanzeYearProfile,
  options?: BuildFinanzeCalculationPromptOptions
): {
  systemPrompt: string;
  userMessage: string;
} {
  const dataBlock = formatProfileDataForPrompt(profile, options);

  const systemPrompt = [
    `Sei un dottore commercialista ed esperto fiscale italiano specializzato in IRPEF lavoro dipendente, modello 730, previdenza complementare (Fondo Pensione) e riscatto di laurea.`,
    `Devi eseguire calcoli matematicamente coerenti, precisi al centesimo e trasparenti secondo la normativa fiscale italiana vigente per l'anno ${profile.anno}.`,
    `REGOLE DI CALCOLO OBBLIGATORIE:`,
    `1. Applica scaglioni e aliquote IRPEF vigenti nell'anno ${profile.anno}, la detrazione lavoro dipendente (TUIR art. 13 rapportata ai giorni lavorati), eventuale taglio del cuneo fiscale / somma integrativa / ulteriore detrazione vigente per il ${profile.anno}, franchigia 129,11 € sulle spese sanitarie al 19%, altre detrazioni al 19%, eventuali tagli/massimali alle detrazioni per redditi elevati se applicabili nel ${profile.anno}, e plafond annuo di deducibilità della previdenza complementare vigente nel ${profile.anno} (incluso eventuale extra giovani se indicato).`,
    `2. Ogni totale deve essere rigorosamente coerente con la somma/sottrazione delle sue voci e con la sua formulaTestuale. Verifica aritmeticamente ogni passaggio prima di scrivere il JSON!`,
    `3. Per "Reddito complessivo annuo base" mostra chiaramente come si passa dalla RAL annua effettiva (con i periodi mensili), meno contributi INPS dipendente, più altri redditi imponibili IRPEF.`,
    `4. Per "Reddito complessivo imponibile" mostra chiaramente il reddito complessivo annuo base meno gli oneri deducibili ammessi (Fondo Pensione entro il plafond deducibile dell'anno ${profile.anno}, Riscatto Laurea se deducibile, ecc.).`,
    `5. Per "IRPEF lorda" mostra il calcolo esatto scaglione per scaglione (base imponibile dello scaglione × aliquota = imposta dello scaglione).`,
    `6. Per "Totale detrazioni" elenca ogni singola detrazione (detrazione lavoro dipendente art. 13, eventuale ulteriore detrazione / taglio cuneo fiscale ${profile.anno}, spese sanitarie 19% oltre franchigia 129,11 €, altre spese 19%, detrazioni dirette in 730, eventuale detrazione riscatto laurea se applicabile).`,
    `7. Per "IRPEF netta" mostra IRPEF lorda − Totale detrazioni (con floor a 0 € se incapiente, segnalando l'eventuale incapienza).`,
    `8. Nella sezione "ottimizzazione" calcola esattamente quanto conviene versare ancora nel Fondo Pensione (fino al plafond) o nel Riscatto Laurea per abbattere l'imponibile e recuperare quanti più soldi possibili (in € netti, considerando aliquota marginale IRPEF + effetto su detrazioni lavoro dipendente / taglio cuneo).`,
    `9. Rispondi ESCLUSIVAMENTE con un singolo oggetto JSON valido (nessun testo fuori dal JSON, nessun commento). Tutti i numeri devono essere numeri JSON (es. 32691.6, NON stringhe con €).`,
  ].join('\n');

  const userMessage = [
    `Considerando i seguenti dati fiscali dell'utente per l'anno ${profile.anno}:`,
    '',
    dataBlock,
    '',
    `Esegui tutti i calcoli relativi a reddito, deducibilità, scaglioni IRPEF, detrazioni e ottimizzazione fiscale per l'anno ${profile.anno}.`,
    `Per OGNI totale indica sempre il calcolo esplicito con i nomi delle singole voci e i rispettivi valori.`,
    '',
    `CHECKLIST OBBLIGATORIA DI CONTROLLO UNIVERSALE (applica dinamicamente all'anno fiscale di riferimento indicato negli input, senza modificare la struttura del JSON):`,
    '',
    `1. INTEGRITÀ DEI DATI E NORMATIVA DELL'ANNO:`,
    `   - Usa esattamente i valori numerici forniti in input senza alterarli o ricalcolare ciò che è già indicato come dato reale (es. imponibile fiscale e contributi INPS da cedolini/CU).`,
    `   - Applica esclusivamente la normativa fiscale italiana vigente per l'anno fiscale di riferimento indicato negli input (scaglioni IRPEF, soglie e formule delle detrazioni, misure di taglio del cuneo fiscale, plafond fondo pensione, eventuali tagli alle detrazioni per redditi elevati). Riporta ogni regola e riferimento normativo in "regoleApplicate".`,
    '',
    `2. DIVIETO DI DOPPIA DEDUZIONE:`,
    `   - Se viene fornito un imponibile fiscale da lavoro dipendente REALE (da cedolini o conguaglio), considera che è già al netto dei contributi previdenziali obbligatori (INPS) e, di norma, anche dei versamenti al Fondo Pensione effettuati tramite busta paga (quota dipendente + quota azienda). Non sottrarli una seconda volta dall'imponibile.`,
    `   - Deduci ulteriormente soltanto eventuali versamenti volontari extra fuori busta paga e gli altri oneri deducibili esterni (es. riscatto laurea, contributi volontari) nei limiti previsti per l'anno.`,
    `   - Segnala esplicitamente in "controlliEMancanze" eventuali ambiguità o il confronto tra versamenti totali al Fondo Pensione (busta paga + azienda + volontari) e il plafond annuo di deducibilità dell'anno (inclusa l'eventuale extra-deducibilità se "prima occupazione post-2007" è SÌ).`,
    '',
    `3. CUMULO REDDITI E RICALCOLO DETRAZIONI (CONGUAGLIO):`,
    `   - Se sono presenti più fonti di reddito (es. più CU o altri redditi imponibili IRPEF), sommale per determinare il Reddito Complessivo effettivo su cui calcolare:`,
    `     a) gli scaglioni IRPEF dell'anno;`,
    `     b) il décalage delle detrazioni da lavoro dipendente/assimilati (art. 13 TUIR, rapportato ai giorni effettivi di lavoro con tetto massimo di 365 giorni annui, o 366 se anno bisestile) e le eventuali ulteriori detrazioni/bonus del cuneo fiscale vigenti nell'anno.`,
    `   - In "controlliEMancanze", evidenzia la differenza (possibile debito o credito) rispetto alle detrazioni già applicate nei cedolini/CU.`,
    '',
    `4. VERIFICA DEDUZIONI E DETRAZIONI:`,
    `   - Verifica il corretto trattamento fiscale (deduzione integrale dall'imponibile per criterio di cassa vs detrazione percentuale, eventuali quote pluriennali o limiti massimi di spesa) per ogni spesa inserita (riscatto laurea nella tipologia indicata, spese sanitarie al netto della franchigia vigente, altre spese detraibili, detrazioni dirette in dichiarazione).`,
    `   - Controlla esplicitamente in "regoleApplicate" la presenza di eventuali limiti, franchigie o tagli alle detrazioni per redditi elevati previsti nell'anno fiscale di riferimento (indicando "non applicabile / 0,00 €" se il reddito è sotto soglia).`,
    `   - Verifica l'eventuale incapienza fiscale (se il totale detrazioni supera l'IRPEF lorda, limita l'IRPEF netta a 0,00 € e segnala la quota di detrazioni persa in "controlliEMancanze").`,
    '',
    `5. RICONCILIAZIONE RITENUTE E ADDIZIONALI (STIMA SALDO DICHIARAZIONE):`,
    `   - In "controlliEMancanze", confronta sempre l'IRPEF netta ricalcolata con la somma di tutte le ritenute IRPEF già trattenute (da lavoro dipendente + da eventuali altri redditi) e indica il saldo stimato (a credito o a debito) in dichiarazione.`,
    `   - Se sono presenti addizionali regionali e comunali già trattenute, riportane il totale e segnala la necessità di conguaglio in base al domicilio fiscale effettivo (e l'eventuale mancanza delle aliquote comunali/regionali puntuali se non fornite in input).`,
    `   - Per il saldo in dichiarazione (credito/debito), confronta sempre l'IRPEF netta ricalcolata (già al netto di TUTTE le detrazioni, incluso il taglio del cuneo fiscale) con l'IRPEF netta EFFETTIVA già versata (trattenuta nei cedolini meno l'eventuale ulteriore detrazione/bonus cuneo già erogato come competenza in busta paga).`,
    '',
    `6. COERENZA ARITMETICA DEL JSON:`,
    `   - In ogni oggetto riepilogativo del JSON ("redditoComplessivoBase", "redditoComplessivoImponibile", "irpefLorda", "totaleDetrazioni", "irpefNetta"), il campo numerico "totale" deve coincidere al centesimo con la somma algebrica esatta di "valore" (con relativo "segno": "+" o "-") di tutte le "voci" elencate in quel blocco, e "formulaTestuale" deve riflettere esattamente gli stessi numeri.`,
    '',
    `Restituisci ESCLUSIVAMENTE un JSON con questa struttura esatta:`,
    `{`,
    `  "redditoComplessivoBase": {`,
    `    "titolo": "Reddito complessivo annuo base",`,
    `    "totale": 0,`,
    `    "formulaTestuale": "RAL annua effettiva (X €) − Contributi INPS (Y €) + Altri redditi (Z €) = Totale €",`,
    `    "voci": [`,
    `      { "nome": "RAL annua effettiva", "segno": "+", "valore": 0, "dettaglio": "..." }`,
    `    ]`,
    `  },`,
    `  "redditoComplessivoImponibile": {`,
    `    "titolo": "Reddito complessivo imponibile",`,
    `    "totale": 0,`,
    `    "formulaTestuale": "...",`,
    `    "voci": [ { "nome": "...", "segno": "+", "valore": 0, "dettaglio": "..." } ]`,
    `  },`,
    `  "irpefLorda": {`,
    `    "titolo": "IRPEF lorda",`,
    `    "totale": 0,`,
    `    "formulaTestuale": "...",`,
    `    "voci": [ { "nome": "1° scaglione ...", "segno": "+", "valore": 0, "dettaglio": "base × aliquota%" } ]`,
    `  },`,
    `  "totaleDetrazioni": {`,
    `    "titolo": "Totale detrazioni",`,
    `    "totale": 0,`,
    `    "formulaTestuale": "...",`,
    `    "voci": [ { "nome": "...", "segno": "+", "valore": 0, "dettaglio": "..." } ]`,
    `  },`,
    `  "irpefNetta": {`,
    `    "titolo": "IRPEF netta",`,
    `    "totale": 0,`,
    `    "formulaTestuale": "IRPEF lorda (...) − Totale detrazioni (...) = ...",`,
    `    "voci": [ { "nome": "IRPEF lorda", "segno": "+", "valore": 0 }, { "nome": "Totale detrazioni", "segno": "-", "valore": 0 } ]`,
    `  },`,
    `  "ottimizzazione": {`,
    `    "plafondFondoPensioneAnno": 0,`,
    `    "versatoFondoPensioneTotale": 0,`,
    `    "deducibileResiduoFondoPensione": 0,`,
    `    "aliquotaMarginaleEffettivaPct": 0,`,
    `    "risparmioFiscaleAttuale": 0,`,
    `    "risparmioPotenzialeSaturandoFp": 0,`,
    `    "strategiaConsigliata": "Sintesi chiara e numerica su cosa conviene fare.",`,
    `    "confrontoFpVsRiscatto": "Confronto chiaro tra convenienza di versare nel Fondo Pensione rispetto al Riscatto Laurea (agevolato/ordinario).",`,
    `    "azioniSuggerite": [`,
    `      { "titolo": "...", "importoSuggerito": 0, "risparmioStimato": 0, "spiegazione": "..." }`,
    `    ]`,
    `  },`,
    `  "regoleApplicate": [`,
    `    { "ambito": "Scaglioni IRPEF ${profile.anno}", "regola": "...", "riferimento": "..." }`,
    `  ],`,
    `  "controlliEMancanze": [`,
    `    "Voce o caso particolare da verificare..."`,
    `  ]`,
    `}`,
  ].join('\n');

  return { systemPrompt, userMessage };
}

export type FinanzeAuditPreset = 'verifica_regole' | 'controlla_mancanze' | 'confronto_fp_riscatto';

export function buildFinanzeAuditPrompt(
  profile: FinanzeYearProfile,
  question: string,
  preset?: FinanzeAuditPreset
): { systemPrompt: string; userMessage: string } {
  const dataBlock = formatProfileDataForPrompt(profile);
  const calc = profile.lastCalculation;

  const calcSummary = calc
    ? [
        `Ultimo calcolo generato (${calc.anno}):`,
        `- Reddito complessivo annuo base: ${formatEuro(calc.redditoComplessivoBase.totale)} (${calc.redditoComplessivoBase.formulaTestuale})`,
        `- Reddito complessivo imponibile: ${formatEuro(calc.redditoComplessivoImponibile.totale)} (${calc.redditoComplessivoImponibile.formulaTestuale})`,
        `- IRPEF lorda: ${formatEuro(calc.irpefLorda.totale)} (${calc.irpefLorda.formulaTestuale})`,
        `- Totale detrazioni: ${formatEuro(calc.totaleDetrazioni.totale)} (${calc.totaleDetrazioni.formulaTestuale})`,
        `- IRPEF netta: ${formatEuro(calc.irpefNetta.totale)} (${calc.irpefNetta.formulaTestuale})`,
        `- Plafond FP anno: ${formatEuro(calc.ottimizzazione.plafondFondoPensioneAnno)} | Versato FP: ${formatEuro(calc.ottimizzazione.versatoFondoPensioneTotale)} | Residuo deducibile FP: ${formatEuro(calc.ottimizzazione.deducibileResiduoFondoPensione)}`,
        calc.regoleApplicate.length > 0
          ? `- Regole attualmente usate:\n${calc.regoleApplicate.map((r) => `  • [${r.ambito}] ${r.regola}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : 'Nessun calcolo AI è stato ancora generato per questo anno.';

  const presetInstructions: Record<FinanzeAuditPreset, string> = {
    verifica_regole:
      `Mostra in modo ordinato e completo TUTTE le regole fiscali italiane applicabili per l'anno ${profile.anno} (scaglioni IRPEF, detrazione lavoro dipendente art. 13, taglio del cuneo fiscale / somma integrativa, plafond fondo pensione, regime riscatto laurea agevolato vs ordinario, franchigie e tetti alle detrazioni 19%) e verifica se nel calcolo attuale c'è qualsiasi imprecisione o norma aggiornata da correggere.`,
    controlla_mancanze:
      `Fai un audit fiscale critico sui dati e sul calcolo attuale per l'anno ${profile.anno}: stiamo considerando tutto ciò che conta? Elenca chiaramente eventuali deduzioni, detrazioni, soglie critiche (es. salto di scaglione, soglie taglio cuneo, addizionali regionali/comunali, bonus/premi di risultato, familiari a carico, incapienza fiscale, contributi fondo pensione non dedotti da comunicare al fondo) che potrebbero far cambiare l'esito o far recuperare altri soldi.`,
    confronto_fp_riscatto:
      `Confronta numericamente per la mia situazione dell'anno ${profile.anno} la convenienza tra: (A) versare di più nel Fondo Pensione fino al plafond deducibile e (B) pagare il Riscatto Laurea (confrontando anche Agevolato vs Ordinario). Mostra per ciascuna opzione l'esborso, il risparmio fiscale immediato in € e %, il costo netto reale e quale strategia conviene di più.`,
  };

  const finalQuestion = preset ? presetInstructions[preset] : question.trim();

  const systemPrompt = [
    `Sei un consulente fiscale italiano esperto, chiaro, rigoroso e trasparente integrato nell'app myLife.`,
    `Rispondi in italiano usando Markdown pulito (titoli brevi, elenchi puntati, grassetto per importi e formule).`,
    `Quando citi importi o calcoli, mostra SEMPRE i nomi delle voci e i rispettivi valori numerici in euro.`,
    `Se noti limiti di conoscenza su normative di anni futuri non ancora approvate, segnalalo onestamente e indica cosa verificare nella Legge di Bilancio dell'anno ${profile.anno}.`,
  ].join('\n');

  const userMessage = [
    `Dati fiscali inseriti dall'utente:`,
    dataBlock,
    '',
    calcSummary,
    '',
    `Richiesta dell'utente:`,
    finalQuestion,
  ].join('\n');

  return { systemPrompt, userMessage };
}

/** Estrae e valida il JSON restituito dall'AI, con fallback resiliente se il modello aggiunge testo o usa numeri formattati. */
export function parseFinanzeAiResponse(
  rawText: string,
  meta: { anno: number; provider: string; model: string; promptSnapshot: string }
): FinanzeAiCalculation {
  const now = new Date().toISOString();
  const trimmed = rawText.trim();

  const candidates: string[] = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as Record<string, unknown>;
      if (
        parsed &&
        typeof parsed === 'object' &&
        (parsed.redditoComplessivoBase ||
          parsed.redditoComplessivoImponibile ||
          parsed.irpefLorda ||
          parsed.irpefNetta)
      ) {
        const normalized = normalizeAiCalculation({
          ...parsed,
          generatedAt: now,
          anno: meta.anno,
          provider: meta.provider,
          model: meta.model,
          promptSnapshot: meta.promptSnapshot,
        });
        if (normalized) return normalized;
      }
    } catch {
      // try next candidate
    }
  }

  // Fallback testuale elegante se il modello non ha restituito JSON valido
  return {
    generatedAt: now,
    anno: meta.anno,
    provider: meta.provider,
    model: meta.model,
    promptSnapshot: meta.promptSnapshot,
    redditoComplessivoBase: {
      titolo: 'Reddito complessivo annuo base',
      totale: 0,
      formulaTestuale: 'Vedi risposta completa AI qui sotto',
      voci: [],
    },
    redditoComplessivoImponibile: {
      titolo: 'Reddito complessivo imponibile',
      totale: 0,
      formulaTestuale: 'Vedi risposta completa AI qui sotto',
      voci: [],
    },
    totaleDetrazioni: {
      titolo: 'Totale detrazioni',
      totale: 0,
      formulaTestuale: 'Vedi risposta completa AI qui sotto',
      voci: [],
    },
    irpefLorda: {
      titolo: 'IRPEF lorda',
      totale: 0,
      formulaTestuale: 'Vedi risposta completa AI qui sotto',
      voci: [],
    },
    irpefNetta: {
      titolo: 'IRPEF netta',
      totale: 0,
      formulaTestuale: 'Vedi risposta completa AI qui sotto',
      voci: [],
    },
    ottimizzazione: {
      plafondFondoPensioneAnno: 0,
      versatoFondoPensioneTotale: 0,
      deducibileResiduoFondoPensione: 0,
      aliquotaMarginaleEffettivaPct: 0,
      risparmioFiscaleAttuale: 0,
      risparmioPotenzialeSaturandoFp: 0,
      strategiaConsigliata: '',
      confrontoFpVsRiscatto: '',
      azioniSuggerite: [],
    },
    regoleApplicate: [],
    controlliEMancanze: [],
    rawMarkdownFallback: trimmed,
  };
}

/* ==================== ESTRAZIONE AI DA CEDOLINI PDF (PASSAGGIO 1) ==================== */

export interface FinanzePdfExtractedField {
  campo: string;
  valore: string;
  fonte?: string;
}

export interface FinanzePdfExtractionResult {
  extractedAt: string;
  provider: string;
  model: string;
  fileNames: string[];
  anno: number | null;
  giorniLavoroDipendente: number | null;
  /** Imponibile fiscale / Reddito lavoro dipendente reale (da conguaglio Dicembre/CU o somma cedolini). */
  imponibileFiscaleDipendente: number | null;
  /** RAL annua lorda rilevata dai cedolini. */
  ralAnnuaLorda: number | null;
  /** 12 elementi (Gen..Dic): RAL annualizzata del mese se rilevata nel PDF, null altrimenti. */
  ralMensili: Array<number | null>;
  /** Numero di mensilità contrattuali (es. 13 o 14) se rilevato. */
  mensilitaRilevate: number | null;
  /** Contributi INPS a carico dipendente reali (totale annuo / somma cedolini). */
  contributiInpsDipendente: number | null;
  aliquotaInpsDipendente: number | null;
  fondoPensioneDipendente: PensionContributionInput | null;
  fondoPensioneAzienda: PensionContributionInput | null;
  /** IRPEF netta già trattenuta dal sostituto d'imposta nei cedolini (equivalente CU Punto 21). */
  irpefTrattenutaCedolini: number | null;
  /** Detrazioni lavoro dipendente / art. 13 TUIR già applicate nel riquadro fiscale. */
  detrazioniApplicateCedolini: number | null;
  /** Altre detrazioni per oneri (es. 19% polizze/oneri) già riconosciute dal sostituto in busta paga / conguaglio. */
  detrazioniOneriCedolini: number | null;
  /** Ulteriore detrazione / bonus taglio cuneo fiscale erogato in competenze (non incluso in TOT. DETR.). */
  bonusCuneoErogatoCedolini: number | null;
  addizionaleRegionaleTrattenuta: number | null;
  addizionaleComunaleTrattenuta: number | null;
  mesiRilevati: string[];
  sintesiEstrazione: string;
  campiEstratti: FinanzePdfExtractedField[];
  noteVerifica: string[];
}

function normalizePdfExtraction(raw: unknown): FinanzePdfExtractionResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.extractedAt || typeof obj.extractedAt !== 'string') return null;
  const rawRal = Array.isArray(obj.ralMensili) ? obj.ralMensili : [];
  const ralMensili: Array<number | null> = Array.from({ length: 12 }, (_, idx) =>
    nullableFinite(rawRal[idx], 0, 10_000_000)
  );
  const annoRaw = nullableFinite(obj.anno, 2000, 2100);
  const giorniRaw = nullableFinite(obj.giorniLavoroDipendente, 0, 366);
  const mensRaw = nullableFinite(obj.mensilitaRilevate, 12, 16);
  const fileNames = Array.isArray(obj.fileNames)
    ? obj.fileNames.map((f) => String(f || '').trim()).filter(Boolean)
    : [];
  const mesiRilevati = Array.isArray(obj.mesiRilevati)
    ? obj.mesiRilevati.map((m) => String(m || '').trim()).filter(Boolean)
    : [];
  const campiEstratti: FinanzePdfExtractedField[] = Array.isArray(obj.campiEstratti)
    ? obj.campiEstratti
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          campo: String(c.campo || '').trim(),
          valore: String(c.valore || '').trim(),
          ...(typeof c.fonte === 'string' && c.fonte.trim() ? { fonte: c.fonte.trim() } : {}),
        }))
        .filter((c) => c.campo && c.valore)
    : [];
  const noteVerifica = Array.isArray(obj.noteVerifica)
    ? obj.noteVerifica.map((n) => String(n || '').trim()).filter(Boolean)
    : [];

  return {
    extractedAt: obj.extractedAt,
    provider: typeof obj.provider === 'string' ? obj.provider : '',
    model: typeof obj.model === 'string' ? obj.model : '',
    fileNames,
    anno: annoRaw !== null ? Math.round(annoRaw) : null,
    giorniLavoroDipendente: giorniRaw !== null ? Math.round(giorniRaw) : null,
    imponibileFiscaleDipendente: nullableFinite(obj.imponibileFiscaleDipendente, 0, 10_000_000),
    ralAnnuaLorda: nullableFinite(obj.ralAnnuaLorda, 0, 10_000_000),
    ralMensili,
    mensilitaRilevate: mensRaw !== null ? Math.round(mensRaw) : null,
    contributiInpsDipendente: nullableFinite(obj.contributiInpsDipendente, 0, 1_000_000),
    aliquotaInpsDipendente: nullableFinite(obj.aliquotaInpsDipendente, 0, 35),
    fondoPensioneDipendente: nullableContribution(obj.fondoPensioneDipendente),
    fondoPensioneAzienda: nullableContribution(obj.fondoPensioneAzienda),
    irpefTrattenutaCedolini: nullableFinite(obj.irpefTrattenutaCedolini, 0, 10_000_000),
    detrazioniApplicateCedolini: nullableFinite(obj.detrazioniApplicateCedolini, 0, 1_000_000),
    detrazioniOneriCedolini: nullableFinite(obj.detrazioniOneriCedolini, 0, 1_000_000),
    bonusCuneoErogatoCedolini: nullableFinite(obj.bonusCuneoErogatoCedolini, 0, 100_000),
    addizionaleRegionaleTrattenuta: nullableFinite(obj.addizionaleRegionaleTrattenuta, 0, 1_000_000),
    addizionaleComunaleTrattenuta: nullableFinite(obj.addizionaleComunaleTrattenuta, 0, 1_000_000),
    mesiRilevati,
    sintesiEstrazione:
      typeof obj.sintesiEstrazione === 'string' ? obj.sintesiEstrazione.trim() : '',
    campiEstratti,
    noteVerifica,
  };
}

export function buildFinanzePdfExtractionPrompt(opts: {
  extractedPdfText: string;
  fileNames: string[];
  currentYear: number;
  hasBinaryAttachments?: boolean;
}): { systemPrompt: string; userMessage: string } {
  const systemPrompt = [
    `Sei un consulente del lavoro e analista esperto di buste paga / cedolini italiani (Zucchetti, TeamSystem, INAZ, SAP, RAI, NoiPA, Certificazione Unica).`,
    `L'utente ha scelto di caricare i propri cedolini in PDF per tutta la parte relativa al LAVORO DIPENDENTE.`,
    `Devi estrarre dai cedolini TUTTI i dati reali importanti del lavoro dipendente con precisione al centesimo (tutti gli altri campi fuori dal lavoro dipendente come spese sanitarie, riscatto laurea, bonifico volontario FP o altri redditi verranno inseriti manualmente dall'utente).`,
    `REGOLE DI ESTRAZIONE OBBLIGATORIE:`,
    `1. ANNO FISCALE ("anno"): rileva l'anno di competenza dai cedolini (es. 2026).`,
    `2. GIORNI DI LAVORO DA DIPENDENTE ("giorniLavoroDipendente"): leggi il progressivo annuo (es. Dicembre/conguaglio = 365) oppure somma i giorni detrazione dei cedolini caricati.`,
    `3. IMPONIBILE FISCALE / REDDITO LAVORO DIPENDENTE ("imponibileFiscaleDipendente"): dato FONDAMENTALE! Cerca il progressivo annuo di Imponibile Fiscale / Reddito Fiscale IRPEF nel cedolino di Dicembre / Conguaglio (o nella CU) oppure somma gli imponibili fiscali dei singoli cedolini letti.`,
    `4. RAL ANNUA LORDA ("ralAnnuaLorda") e RAL MENSILE ("ralMensili", array di ESATTAMENTE 12 elementi da Gennaio [0] a Dicembre [11]):`,
    `   - Rileva le mensilità contrattuali ("mensilitaRilevate", es. 13 o 14).`,
    `   - Per ogni mese presente nei cedolini, indica la RAL annualizzata di quel mese (es. elementi fissi mensili × mensilità contrattuali, o RAL stampata). Se un mese non è nei PDF, metti null.`,
    `5. CONTRIBUTI INPS DIPENDENTE ("contributiInpsDipendente") e ALIQUOTA ("aliquotaInpsDipendente"):`,
    `  - Estrai il totale annuo reale dei SOLI contributi previdenziali obbligatori a carico del dipendente (INPS / IVS / FPLDS / ex-ENPALS / FIS / CIGS / contributo aggiuntivo 1%), includendo sia le mensilità ordinarie sia 13ª, 14ª ed eventuali premi di risultato assoggettati a contribuzione.`,
    `  - PRIORITÀ E ANTI-DOPPIO CONTEGGIO: se nel cedolino di Dicembre/conguaglio (o nella CU) esiste un progressivo annuo esplicito dei contributi previdenziali a carico dipendente, usa quello; altrimenti somma esattamente UNA volta per ogni cedolino mensile (evita di sommare lo stesso mese due volte e non sommare insieme le singole sottovoci IVS/FIS/CIGS e la loro riga di subtotale/totale previdenziale).`,
    `  - ESCLUDI SEMPRE: quota contributi a carico azienda/ditta, Fondo Pensione complementare (es. CRAIPI, Cometa, Fon.Te), casse/fondi di assistenza sanitaria integrativa (es. FAS, FISDE, CASAGIT, FASI, Fondo Est), trattenute sindacali, polizze, cessioni del quinto, IRPEF e addizionali.`,
    `  - VERIFICA DI COERENZA E ALIQUOTA: verifica sempre che il rapporto (contributiInpsDipendente / imponibile previdenziale annuo, se presente nei cedolini) sia coerente con l'aliquota reale a carico dipendente (tipicamente tra 9,19% e 9,50%, o fino a ~10,49% oltre la fascia del contributo aggiuntivo 1%) e riporta tale aliquota percentuale effettiva in "aliquotaInpsDipendente" (es. 9.19 o 9.46).`,
    `6. FONDO PENSIONE DIPENDENTE ("fondoPensioneDipendente") e AZIENDA ("fondoPensioneAzienda"): cerca Fondo Pensione, Previdenza Complementare, CRAIPI, Cometa, Fon.Te, ecc. Estrai il totale annuo reale in euro ({ "mode": "amount", "value": ... }) da progressivo Dicembre o somma dei cedolini (oppure % se presente solo l'aliquota).`,
    `7. IRPEF, DETRAZIONI, BONUS CUNEO E ADDIZIONALI:`,
    `  - "irpefTrattenutaCedolini": PRIORITÀ ASSOLUTA al riquadro fiscale di conguaglio finale di Dicembre (o CU Punto 21): devi riportare SEMPRE l'IRPEF netta EFFETTIVAMENTE trattenuta dal sostituto a fine anno, usando la formula esatta: (IRPEF Lorda annua post-conguaglio − TUTTE le detrazioni annue post-conguaglio applicate dal sostituto nel riquadro fiscale, INCLUSE sia le detrazioni lavoro dipendente art. 13 / familiari a carico sia eventuali detrazioni per oneri 19% riconosciute in busta paga). NON lasciare mai questo valore "al lordo" di una detrazione per oneri già applicata nel cedolino.`,
    `    * ATTENZIONE AI SEGNI NEI CONGUAGLI: in molti software paghe (es. SAP/RAI) il segno "-" indica trattenuta/debito e l'assenza di segno indica rimborso/credito: un conguaglio a credito va SOTTRATTO dall'imposta trattenuta, mai sommato.`,
    `    * Se non è presente un cedolino di Dicembre/conguaglio, somma l'IRPEF netta dei singoli cedolini includendo eventuali ritenute IRPEF a tassazione separata/distinta di 13ª o 14ª (es. voce 84BE).`,
    `    * ESCLUDI sempre le imposte sostitutive (es. premi di risultato detassati al 1%/5%, voce 84BG).`,
    `  - "detrazioniApplicateCedolini": estrai il totale annuo reale delle detrazioni lavoro dipendente / art. 13 TUIR (ed eventuali familiari a carico) applicate nel riquadro fiscale (es. campo TOT. DETR. di Dicembre/conguaglio).`,
    `  - "detrazioniOneriCedolini": cerca se nel cedolino/conguaglio di Dicembre (o nella CU) sono presenti detrazioni per oneri (es. 19% su polizze/premi/erogazioni/contributi associativi riconosciuti dal sostituto, come "Detrazione oneri" o voce separata fuori da TOT. DETR.). Se presenti, estrai il totale annuo esatto in euro (es. 1.98) e assicurati che sia GIÀ stato sottratto da "irpefTrattenutaCedolini"; se assenti o già incluse in TOT. DETR., metti 0.`,
    `  - "bonusCuneoErogatoCedolini": DATO FONDAMENTALE! Cerca se nel corpo del cedolino (spesso nella colonna COMPETENZE, con codici come /4W7, /4Y8 o descrizioni come "Ult.detraz.LDip.", "Cong.ult.detrazione", "Ulteriore detrazione L. 207/2024") viene erogato un bonus/ulteriore detrazione del taglio del cuneo fiscale NON già incluso nel campo "TOT. DETR." del riquadro fiscale. Se presente, estrai la somma annua esatta in euro (es. 1000.00); se invece è già dentro TOT. DETR. o assente, metti 0.`,
    `  - "addizionaleRegionaleTrattenuta" e "addizionaleComunaleTrattenuta": estrai i totali annui reali dell'anno di competenza dai progressivi o dalla somma dei cedolini.`,
    `8. TRASPARENZA: compila "mesiRilevati", "sintesiEstrazione", "campiEstratti" (indicando voce trovata, valore e fonte esatta nel cedolino) e "noteVerifica" (es. eventuali mesi mancanti o anomalie da controllare).`,
    `9. Rispondi ESCLUSIVAMENTE con un singolo oggetto JSON valido, senza testo o commenti esterni. Tutti i numeri devono essere numeri JSON (non stringhe con €).`,
  ].join('\n');

  const filesHeader = `File PDF cedolini caricati (${opts.fileNames.length}): ${opts.fileNames.join(', ')}`;
  const bodyContent = opts.hasBinaryAttachments
    ? `I file PDF originali dei cedolini sono allegati direttamente a questa richiesta come documenti PDF nativi. Leggi tutte le pagine, tabelle, colonne e progressivi direttamente dai PDF allegati senza tralasciare alcun cedolino.`
    : `Contenuto testuale estratto dai PDF (righe e colonne separate da " | "):\n\n${opts.extractedPdfText}`;

  const userMessage = [
    filesHeader,
    `Anno attualmente selezionato nell'app: ${opts.currentYear}`,
    '',
    bodyContent,
    '',
    `Restituisci ESCLUSIVAMENTE un JSON con questa struttura esatta:`,
    `{`,
    `  "anno": 2026,`,
    `  "giorniLavoroDipendente": 365,`,
    `  "imponibileFiscaleDipendente": 33591.93,`,
    `  "ralAnnuaLorda": 37000,`,
    `  "mensilitaRilevate": 14,`,
    `  "ralMensili": [36000, 36000, null, null, null, null, null, null, null, null, null, null],`,
    `  "contributiInpsDipendente": 3400.3,`,
    `  "aliquotaInpsDipendente": 9.19,`,
    `  "fondoPensioneDipendente": { "mode": "amount", "value": 342.53 },`,
    `  "fondoPensioneAzienda": { "mode": "amount", "value": 650.96 },`,
    `  "irpefTrattenutaCedolini": 5721.4,`,
    `  "detrazioniApplicateCedolini": 2110.5,`,
    `  "detrazioniOneriCedolini": 0.0,`,
    `  "bonusCuneoErogatoCedolini": 1000.0,`,
    `  "addizionaleRegionaleTrattenuta": 520.0,`,
    `  "addizionaleComunaleTrattenuta": 240.0,`,
    `  "mesiRilevati": ["Gennaio", "Febbraio"],`,
    `  "sintesiEstrazione": "Sintesi chiara di quanti cedolini sono stati letti, presenza conguaglio di dicembre, mensilità e principali totali estratti.",`,
    `  "campiEstratti": [`,
    `    { "campo": "Imponibile fiscale annuo", "valore": "33.591,93 €", "fonte": "Progressivo fiscale Dicembre / conguaglio" }`,
    `  ],`,
    `  "noteVerifica": [`,
    `    "Eventuali mesi non presenti nei PDF o voci da ricontrollare..."`,
    `  ]`,
    `}`,
  ].join('\n');

  return { systemPrompt, userMessage };
}

function nullableFinite(raw: unknown, min = 0, max = Infinity): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseItalianNumber(raw) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function nullableContribution(raw: unknown): PensionContributionInput | null {
  if (!raw || typeof raw !== 'object') {
    const asNum = nullableFinite(raw, 0, 1_000_000);
    return asNum !== null ? { mode: 'amount', value: asNum } : null;
  }
  const obj = raw as { mode?: unknown; value?: unknown };
  const mode: ContributionMode = obj.mode === 'percent' ? 'percent' : 'amount';
  const max = mode === 'percent' ? 100 : 1_000_000;
  const val = nullableFinite(obj.value, 0, max);
  if (val === null) return null;
  return { mode, value: val };
}

export function parseFinanzePdfExtractionResponse(
  rawText: string,
  meta: { provider: string; model: string; fileNames: string[] }
): FinanzePdfExtractionResult {
  const trimmed = rawText.trim();
  const candidates: string[] = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  let parsed: Record<string, unknown> | null = null;
  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand) as Record<string, unknown>;
      if (obj && typeof obj === 'object') {
        parsed = obj;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsed) {
    throw new Error(
      'L’AI non ha restituito un JSON strutturato leggibile dai cedolini. Riprova o seleziona un modello più capace (es. Gemini Flash / Pro).'
    );
  }

  const normalized = normalizePdfExtraction({
    ...parsed,
    extractedAt: new Date().toISOString(),
    provider: meta.provider,
    model: meta.model,
    fileNames: meta.fileNames,
  });

  if (!normalized) {
    throw new Error('Impossibile leggere i dati estratti dai cedolini.');
  }

  if (normalized.mesiRilevati.length === 0) {
    normalized.mesiRilevati = normalized.ralMensili
      .map((val, idx) => (val !== null ? FINANZE_MONTH_NAMES[idx] : ''))
      .filter(Boolean);
  }
  if (!normalized.sintesiEstrazione) {
    normalized.sintesiEstrazione = `Estratti dati lavoro dipendente da ${meta.fileNames.length} file PDF.`;
  }

  return normalized;
}

/**
 * Salva i dati estratti dai cedolini PDF per la parte lavoro dipendente,
 * lasciando SEMPRE intatti tutti i campi manuali fuori dal lavoro dipendente.
 */
export function applyPdfExtractionToProfile(
  profile: FinanzeYearProfile,
  extraction: FinanzePdfExtractionResult
): FinanzeYearProfile {
  const nextRalMensili = profile.ralMensili.map((existing, idx) => {
    const extractedVal = extraction.ralMensili[idx];
    return extractedVal !== null && extractedVal !== undefined ? extractedVal : existing;
  });

  return syncActiveSimulationInProfile({
    ...profile,
    anno: extraction.anno ?? profile.anno,
    employmentInputMode: 'pdf',
    pdfEmploymentData: extraction,
    giorniLavoroDipendente:
      extraction.giorniLavoroDipendente ?? profile.giorniLavoroDipendente,
    ralMensili: nextRalMensili,
    fondoPensioneDipendente:
      extraction.fondoPensioneDipendente ?? profile.fondoPensioneDipendente,
    fondoPensioneAzienda:
      extraction.fondoPensioneAzienda ?? profile.fondoPensioneAzienda,
    aliquotaInpsDipendente:
      extraction.aliquotaInpsDipendente ?? profile.aliquotaInpsDipendente,
  });
}

/* ==================== ESTRAZIONE AI DA CU / RICEVUTA PDF PER ALTRI REDDITI ==================== */

export interface ExtraIncomeCuExtractionResult {
  categoria: ExtraIncomeCategory;
  descrizione: string;
  importo: number;
  tipoImporto: ExtraIncomeAmountKind;
  ritenutaIrpef: number;
  addizionaliTrattenute: number;
  giorniDetrazione: number | null;
  cuNote: string;
}

export function buildExtraIncomeCuExtractionPrompt(params: {
  extractedPdfText: string;
  fileName: string;
  currentYear: number;
  hasMultimodalAttachment?: boolean;
}): { systemPrompt: string; userMessage: string } {
  const systemPrompt = [
    'Sei un esperto fiscalista italiano specializzato nella lettura di Certificazioni Uniche (CU), borse di studio, ricevute di prestazione occasionale e attestazioni di redditi extra.',
    'Il tuo compito è estrarre i dati fiscali rilevanti ai fini IRPEF/730 da un singolo documento PDF caricato dall’utente.',
    'Rispondi ESCLUSIVAMENTE con un oggetto JSON valido (nessun testo fuori dal JSON).',
    '',
    'REGOLE DI ESTRAZIONE FONDAMENTALI:',
    '1. "importo": estrai l’IMPONIBILE IRPEF LORDO (es. CU punto 1 o punto 2 "Redditi di lavoro dipendente e assimilati", oppure compenso lordo della prestazione occasionale). ESCLUDI SEMPRE l’eventuale IRAP (8,50%) a carico dell’ente/università.',
    '2. "tipoImporto": imposta "lordo" se il documento riporta l’imponibile lordo IRPEF (caso standard di CU e ricevute); imposta "netto" SOLO se nel documento è indicato esclusivamente il netto pagato.',
    '3. "ritenutaIrpef": estrai le ritenute IRPEF già trattenute (es. CU punto 21 "Ritenute IRPEF" o ritenuta d’acconto 20%). Usa 0 se non presenti.',
    '4. "addizionaliTrattenute": somma eventuale addizionale regionale (CU punto 22) + addizionale comunale saldo/acconto (CU punti 26-27-29) già trattenute. Usa 0 se non presenti.',
    '5. "giorniDetrazione": estrai il numero di giorni di detrazione lavoro dipendente/assimilato (CU punto 6) se presente, altrimenti null.',
    '6. "categoria": scegli il valore più adatto tra "borsa_studio", "prestazione_occasionale", "affitto_ordinario", "seconda_cu", "altro".',
    '7. "descrizione": descrizione breve e chiara con ente/sostituto d’imposta e causale (es. "Borsa di studio Master II livello — Università XYZ").',
    '8. "cuNote": nota sintetica con i punti CU letti o eventuali avvertenze (es. "Letti CU punto 2 = 4.147,47 €, punto 21 = 953,92 €").',
    '',
    'Schema JSON esatto richiesto:',
    '{',
    '  "categoria": "borsa_studio" | "prestazione_occasionale" | "affitto_ordinario" | "seconda_cu" | "altro",',
    '  "descrizione": "string",',
    '  "importo": number,',
    '  "tipoImporto": "lordo" | "netto",',
    '  "ritenutaIrpef": number,',
    '  "addizionaliTrattenute": number,',
    '  "giorniDetrazione": number | null,',
    '  "cuNote": "string"',
    '}',
  ].join('\n');

  const trimmedText = params.extractedPdfText.trim();
  const body = params.hasMultimodalAttachment
    ? `Il file PDF originale "${params.fileName}" è allegato direttamente a questa richiesta come documento PDF nativo. Leggi tutte le pagine, caselle e punti CU direttamente dal PDF allegato.`
    : trimmedText
      ? `TESTO ESTRATTO DAL PDF (${params.fileName}):\n\n${trimmedText}`
      : `Nessun testo leggibile estratto dal PDF "${params.fileName}".`;

  const userMessage = [
    `Anno fiscale di riferimento nell'app: ${params.currentYear}.`,
    `File caricato: ${params.fileName}.`,
    '',
    body,
    '',
    'Restituisci ESCLUSIVAMENTE il JSON conforme allo schema.',
  ].join('\n');

  return { systemPrompt, userMessage };
}

export function parseExtraIncomeCuExtractionResponse(
  rawText: string,
  fileName: string
): ExtraIncomeCuExtractionResult {
  const trimmed = rawText.trim();
  const candidates: string[] = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  let parsedObj: Record<string, unknown> | null = null;
  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand) as Record<string, unknown>;
      if (obj && typeof obj === 'object') {
        parsedObj = obj;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsedObj) {
    throw new Error(
      `L'AI non ha restituito un JSON valido per la lettura della CU (${fileName}). Riprova o usa la configurazione manuale.`
    );
  }

  const validCategories: ExtraIncomeCategory[] = [
    'borsa_studio',
    'prestazione_occasionale',
    'affitto_ordinario',
    'seconda_cu',
    'altro',
  ];
  const categoria: ExtraIncomeCategory = validCategories.includes(
    parsedObj.categoria as ExtraIncomeCategory
  )
    ? (parsedObj.categoria as ExtraIncomeCategory)
    : 'altro';

  const importo = finiteNumber(parsedObj.importo, 0, 0, 10_000_000);
  const ritenutaIrpef = finiteNumber(parsedObj.ritenutaIrpef, 0, 0, 10_000_000);
  const addizionaliTrattenute = finiteNumber(parsedObj.addizionaliTrattenute, 0, 0, 1_000_000);
  const rawDays = parsedObj.giorniDetrazione;
  const giorniDetrazione =
    rawDays === null || rawDays === undefined || rawDays === ''
      ? null
      : Math.round(finiteNumber(rawDays, 0, 0, 366));

  return {
    categoria,
    descrizione:
      typeof parsedObj.descrizione === 'string' && parsedObj.descrizione.trim()
        ? parsedObj.descrizione.trim().slice(0, 160)
        : fileName.replace(/\.pdf$/i, ''),
    importo,
    tipoImporto: parsedObj.tipoImporto === 'netto' ? 'netto' : 'lordo',
    ritenutaIrpef,
    addizionaliTrattenute,
    giorniDetrazione,
    cuNote:
      typeof parsedObj.cuNote === 'string' && parsedObj.cuNote.trim()
        ? parsedObj.cuNote.trim().slice(0, 300)
        : `Dati estratti da ${fileName}`,
  };
}


