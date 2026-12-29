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

export interface FinanzeYearProfile {
  anno: number;
  giorniLavoroDipendente: number;
  /** RAL annualizzata attiva in ciascuno dei 12 mesi (Gennaio..Dicembre). Inserisci 0 se non lavorato. */
  ralMensili: number[];
  fondoPensioneDipendente: PensionContributionInput;
  fondoPensioneAzienda: PensionContributionInput;
  fondoPensioneVolontario: number;
  riscattoLaureaImporto: number;
  riscattoLaureaTipo: RiscattoLaureaTipo;
  speseSanitarie: number;
  altreSpeseDetraibili19: number;
  detrazioniDirette730: number;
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
  ralAnnuaEffettiva: number;
  mesiLavorati: number;
  ralPeriodi: RalPeriod[];
  inpsStimatoEuro: number;
  redditoBaseStimatoEuro: number;
  fpDipendenteEuro: number;
  fpAziendaEuro: number;
  fpVolontarioEuro: number;
  fpTotaleVersatoEuro: number;
}

const DEFAULT_YEAR = 2026;
const DEFAULT_RAL = 36000;

export function createDefaultYearProfile(anno: number = DEFAULT_YEAR): FinanzeYearProfile {
  return {
    anno,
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

function normalizeYearProfile(raw: unknown, fallbackYear: number): FinanzeYearProfile {
  const base = createDefaultYearProfile(fallbackYear);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<FinanzeYearProfile>;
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

  return {
    anno,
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
    altriRedditiImponibiliIrpef: finiteNumber(obj.altriRedditiImponibiliIrpef, 0, 0, 10_000_000),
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

/** Riepilogo istantaneo degli input (calcolato lato client in 0 ms mentre l'utente compila i campi). */
export function computeInputSummary(profile: FinanzeYearProfile): FinanzeInputSummary {
  const ralPeriodi = groupRalPeriods(profile.ralMensili);
  let ralAnnuaEffettiva = 0;
  let mesiLavorati = 0;
  for (let i = 0; i < 12; i++) {
    const val = Math.max(0, Number.isFinite(profile.ralMensili[i]) ? profile.ralMensili[i] : 0);
    ralAnnuaEffettiva += val / 12;
    if (val > 0) mesiLavorati += 1;
  }

  const fpDipendenteEuro =
    profile.fondoPensioneDipendente.mode === 'percent'
      ? ralAnnuaEffettiva * (profile.fondoPensioneDipendente.value / 100)
      : profile.fondoPensioneDipendente.value;

  const fpAziendaEuro =
    profile.fondoPensioneAzienda.mode === 'percent'
      ? ralAnnuaEffettiva * (profile.fondoPensioneAzienda.value / 100)
      : profile.fondoPensioneAzienda.value;

  const fpVolontarioEuro = Math.max(0, profile.fondoPensioneVolontario);
  const fpTotaleVersatoEuro = fpDipendenteEuro + fpAziendaEuro + fpVolontarioEuro;
  const inpsStimatoEuro = ralAnnuaEffettiva * (profile.aliquotaInpsDipendente / 100);
  const redditoBaseStimatoEuro =
    Math.max(0, ralAnnuaEffettiva - inpsStimatoEuro) + Math.max(0, profile.altriRedditiImponibiliIrpef);

  return {
    ralAnnuaEffettiva,
    mesiLavorati,
    ralPeriodi,
    inpsStimatoEuro,
    redditoBaseStimatoEuro,
    fpDipendenteEuro,
    fpAziendaEuro,
    fpVolontarioEuro,
    fpTotaleVersatoEuro,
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

/** Costruisce il riepilogo testuale pulito dei dati utente da inserire in qualsiasi prompt AI. */
export function formatProfileDataForPrompt(profile: FinanzeYearProfile): string {
  const s = computeInputSummary(profile);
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

  const lines = [
    `- Anno fiscale di riferimento: ${profile.anno}`,
    `- Giorni di lavoro da dipendente: ${profile.giorniLavoroDipendente} giorni`,
    `- RAL mensile (valore annualizzato attivo mese per mese): ${ralMonthlyDetail}`,
    `- Sintesi periodi RAL: ${ralPeriodsStr}`,
    `- RAL annua effettiva ponderata sui 12 mesi (Σ RAL_mese / 12): ${formatEuro(s.ralAnnuaEffettiva)} (${s.mesiLavorati} mesi con RAL > 0)`,
    `- Aliquota contributi previdenziali INPS a carico dipendente: ${profile.aliquotaInpsDipendente}% (stima contributi INPS: ${formatEuro(s.inpsStimatoEuro)})`,
    `- Versamento dipendente al Fondo Pensione: ${fpDipLabel}`,
    `- Versamento azienda al Fondo Pensione: ${fpAzLabel}`,
    `- Versamento volontario extra al Fondo Pensione: ${formatEuro(s.fpVolontarioEuro)}`,
    `- Totale versamenti al Fondo Pensione (dipendente + azienda + volontario): ${formatEuro(s.fpTotaleVersatoEuro)}`,
    `- Prima occupazione post-2007 (eventuale extra deducibilità giovani nei primi 20 anni): ${profile.primaOccupazionePost2007 ? 'SÌ' : 'NO'}`,
    `- Versamento Riscatto Laurea: ${formatEuro(profile.riscattoLaureaImporto)} — Tipologia: ${profile.riscattoLaureaTipo === 'ordinario' ? 'Ordinario / Normale (onere deducibile dal reddito complessivo)' : 'Agevolato (onere deducibile se per sé, oppure soggetto al regime vigente nell’anno — verifica e applica la regola corretta per il ' + profile.anno + ')'}`,
    `- Spese sanitarie annue sostenute: ${formatEuro(profile.speseSanitarie)}`,
    `- Altre spese detraibili al 19%: ${formatEuro(profile.altreSpeseDetraibili19)}`,
    `- Detrazioni dirette in 730 (es. affitto, ristrutturazioni, bonus edilizi): ${formatEuro(profile.detrazioniDirette730)}`,
    `- Altri redditi imponibili IRPEF: ${formatEuro(profile.altriRedditiImponibiliIrpef)}`,
  ];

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

export function buildFinanzeCalculationPrompt(profile: FinanzeYearProfile): {
  systemPrompt: string;
  userMessage: string;
} {
  const dataBlock = formatProfileDataForPrompt(profile);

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
  /** 12 elementi (Gen..Dic): numero se il mese è stato rilevato nel PDF, null altrimenti. */
  ralMensili: Array<number | null>;
  fondoPensioneDipendente: PensionContributionInput | null;
  fondoPensioneAzienda: PensionContributionInput | null;
  fondoPensioneVolontario: number | null;
  riscattoLaureaImporto: number | null;
  riscattoLaureaTipo: RiscattoLaureaTipo | null;
  speseSanitarie: number | null;
  altreSpeseDetraibili19: number | null;
  detrazioniDirette730: number | null;
  altriRedditiImponibiliIrpef: number | null;
  aliquotaInpsDipendente: number | null;
  mesiRilevati: string[];
  sintesiEstrazione: string;
  campiEstratti: FinanzePdfExtractedField[];
  noteVerifica: string[];
}

export function buildFinanzePdfExtractionPrompt(opts: {
  extractedPdfText: string;
  fileNames: string[];
  currentYear: number;
  hasBinaryAttachments?: boolean;
}): { systemPrompt: string; userMessage: string } {
  const systemPrompt = [
    `Sei un consulente del lavoro e analista esperto di buste paga / cedolini italiani (Zucchetti, TeamSystem, INAZ, SAP, RAI, NoiPA, Certificazione Unica).`,
    `Il tuo compito è leggere attentamente tutti i cedolini forniti dall'utente ed estrarre SOLO i valori reali presenti nei documenti per compilare i campi del simulatore fiscale.`,
    `REGOLE DI ESTRAZIONE OBBLIGATORIE:`,
    `1. ANNO FISCALE ("anno"): rileva l'anno di competenza dai cedolini (es. 2026).`,
    `2. GIORNI DI LAVORO DA DIPENDENTE ("giorniLavoroDipendente"): leggi il progressivo annuo di giorni detrazione lavoro dipendente (es. nel cedolino di Dicembre / conguaglio = 365 o 366), oppure somma i giorni detrazione dei singoli mesi letti.`,
    `3. RAL MENSILE ("ralMensili", array di ESATTAMENTE 12 elementi da Gennaio [0] a Dicembre [11]):`,
    `   - Per ogni mese presente nei cedolini, determina la RAL annualizzata attiva in quel mese (es. se il cedolino mostra elementi fissi mensili / paga base + contingenza + superminimo + scatti, moltiplica per il numero di mensilità contrattuali del contratto — tipicamente 13 o 14 se presente 14ª mensilità — oppure usa direttamente la RAL / retribuzione annua se stampata; se varia da un mese all'altro per promozione o scatto, riporta il valore corretto per ciascun mese!).`,
    `   - Se un mese NON è presente nei PDF caricati, metti null (NON inventare valori). Se un mese risulta presente con 0 giorni/non lavorato, metti 0.`,
    `4. FONDO PENSIONE DIPENDENTE ("fondoPensioneDipendente"): cerca voci come Fondo Pensione, Previdenza Complementare, CRAIPI, Cometa, Fon.Te, Fondo Est, Contributo dipendente/lavoratore. Se trovi i contributi in euro (somma dei cedolini o progressivo annuo), usa { "mode": "amount", "value": <totale annuo in €> }. Se trovi solo una percentuale senza importi, usa { "mode": "percent", "value": <aliquota %> }. Se assente, null.`,
    `5. FONDO PENSIONE AZIENDA ("fondoPensioneAzienda"): cerca contributo azienda / quota ditta / carico datore al fondo pensione. Usa { "mode": "amount", "value": <totale annuo in €> } (o "percent" se solo %). Se assente, null.`,
    `6. VERSAMENTO VOLONTARIO FP, RISCATTO LAUREA, SPESE SANITARIE, ALTRE SPESE 19%, DETRAZIONI DIRETTE 730, ALTRI REDDITI IRPEF: estrai solo se esplicitamente presenti nei documenti (es. CU o conguaglio); altrimenti imposta null (così non sovrascriviamo i dati inseriti manualmente dall'utente).`,
    `7. ALIQUOTA INPS DIPENDENTE ("aliquotaInpsDipendente"): se visibile (es. 9.19 o 9.49), restituisci il numero percentuale; altrimenti null.`,
    `8. TRASPARENZA: compila "mesiRilevati", "sintesiEstrazione", "campiEstratti" (indicando voce trovata nel cedolino e valore) e "noteVerifica" (es. campi non presenti in busta paga da inserire a mano).`,
    `9. Rispondi ESCLUSIVAMENTE con un singolo oggetto JSON valido, senza testo o commenti esterni. Tutti i numeri devono essere numeri JSON (non stringhe con €).`,
  ].join('\n');

  const filesHeader = `File PDF caricati (${opts.fileNames.length}): ${opts.fileNames.join(', ')}`;
  const bodyContent = opts.hasBinaryAttachments
    ? `I PDF allegati sono stati forniti direttamente come documenti allegati (PDF scansionati/immagine). Leggi tutte le pagine di ciascun allegato.`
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
    `  "ralMensili": [36000, 36000, null, null, null, null, null, null, null, null, null, null],`,
    `  "fondoPensioneDipendente": { "mode": "amount", "value": 342.53 },`,
    `  "fondoPensioneAzienda": { "mode": "amount", "value": 650.96 },`,
    `  "fondoPensioneVolontario": null,`,
    `  "riscattoLaureaImporto": null,`,
    `  "riscattoLaureaTipo": null,`,
    `  "speseSanitarie": null,`,
    `  "altreSpeseDetraibili19": null,`,
    `  "detrazioniDirette730": null,`,
    `  "altriRedditiImponibiliIrpef": null,`,
    `  "aliquotaInpsDipendente": 9.19,`,
    `  "mesiRilevati": ["Gennaio", "Febbraio"],`,
    `  "sintesiEstrazione": "Sintesi chiara di quanti cedolini sono stati letti, mensilità contrattuali rilevate e principali valori estratti.",`,
    `  "campiEstratti": [`,
    `    { "campo": "RAL Gennaio–Dicembre", "valore": "36.000,00 €", "fonte": "Retribuzione fissa mensile × 14 mensilità" }`,
    `  ],`,
    `  "noteVerifica": [`,
    `    "Spese sanitarie, riscatto laurea e versamento volontario FP non compaiono nei cedolini: aggiungili manualmente prima di cliccare Genera calcolo."`,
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

  const rawRal = Array.isArray(parsed.ralMensili) ? parsed.ralMensili : [];
  const ralMensili: Array<number | null> = Array.from({ length: 12 }, (_, idx) =>
    nullableFinite(rawRal[idx], 0, 10_000_000)
  );

  const annoRaw = nullableFinite(parsed.anno, 2000, 2100);
  const giorniRaw = nullableFinite(parsed.giorniLavoroDipendente, 0, 366);
  const tipoRaw = typeof parsed.riscattoLaureaTipo === 'string' ? parsed.riscattoLaureaTipo.toLowerCase() : '';
  const riscattoLaureaTipo: RiscattoLaureaTipo | null =
    tipoRaw.includes('ordinar') || tipoRaw.includes('normal')
      ? 'ordinario'
      : tipoRaw.includes('agevol')
        ? 'agevolato'
        : null;

  const mesiRilevati = Array.isArray(parsed.mesiRilevati)
    ? parsed.mesiRilevati.map((m) => String(m || '').trim()).filter(Boolean)
    : ralMensili
        .map((val, idx) => (val !== null ? FINANZE_MONTH_NAMES[idx] : ''))
        .filter(Boolean);

  const campiEstratti: FinanzePdfExtractedField[] = Array.isArray(parsed.campiEstratti)
    ? parsed.campiEstratti
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          campo: String(c.campo || '').trim(),
          valore: String(c.valore || '').trim(),
          ...(typeof c.fonte === 'string' && c.fonte.trim() ? { fonte: c.fonte.trim() } : {}),
        }))
        .filter((c) => c.campo && c.valore)
    : [];

  const noteVerifica = Array.isArray(parsed.noteVerifica)
    ? parsed.noteVerifica.map((n) => String(n || '').trim()).filter(Boolean)
    : [];

  return {
    extractedAt: new Date().toISOString(),
    provider: meta.provider,
    model: meta.model,
    fileNames: meta.fileNames,
    anno: annoRaw !== null ? Math.round(annoRaw) : null,
    giorniLavoroDipendente: giorniRaw !== null ? Math.round(giorniRaw) : null,
    ralMensili,
    fondoPensioneDipendente: nullableContribution(parsed.fondoPensioneDipendente),
    fondoPensioneAzienda: nullableContribution(parsed.fondoPensioneAzienda),
    fondoPensioneVolontario: nullableFinite(parsed.fondoPensioneVolontario, 0, 1_000_000),
    riscattoLaureaImporto: nullableFinite(parsed.riscattoLaureaImporto, 0, 1_000_000),
    riscattoLaureaTipo,
    speseSanitarie: nullableFinite(parsed.speseSanitarie, 0, 1_000_000),
    altreSpeseDetraibili19: nullableFinite(parsed.altreSpeseDetraibili19, 0, 1_000_000),
    detrazioniDirette730: nullableFinite(parsed.detrazioniDirette730, 0, 1_000_000),
    altriRedditiImponibiliIrpef: nullableFinite(parsed.altriRedditiImponibiliIrpef, 0, 10_000_000),
    aliquotaInpsDipendente: nullableFinite(parsed.aliquotaInpsDipendente, 0, 35),
    mesiRilevati,
    sintesiEstrazione:
      typeof parsed.sintesiEstrazione === 'string' && parsed.sintesiEstrazione.trim()
        ? parsed.sintesiEstrazione.trim()
        : `Estratti dati da ${meta.fileNames.length} file PDF.`,
    campiEstratti,
    noteVerifica,
  };
}

/** Applica al profilo dell'anno solo i campi effettivamente estratti dai PDF (preservando gli altri). */
export function applyPdfExtractionToProfile(
  profile: FinanzeYearProfile,
  extraction: FinanzePdfExtractionResult
): FinanzeYearProfile {
  const nextRalMensili = profile.ralMensili.map((existing, idx) => {
    const extractedVal = extraction.ralMensili[idx];
    return extractedVal !== null && extractedVal !== undefined ? extractedVal : existing;
  });

  return {
    ...profile,
    anno: extraction.anno ?? profile.anno,
    giorniLavoroDipendente:
      extraction.giorniLavoroDipendente ?? profile.giorniLavoroDipendente,
    ralMensili: nextRalMensili,
    fondoPensioneDipendente:
      extraction.fondoPensioneDipendente ?? profile.fondoPensioneDipendente,
    fondoPensioneAzienda:
      extraction.fondoPensioneAzienda ?? profile.fondoPensioneAzienda,
    fondoPensioneVolontario:
      extraction.fondoPensioneVolontario ?? profile.fondoPensioneVolontario,
    riscattoLaureaImporto:
      extraction.riscattoLaureaImporto ?? profile.riscattoLaureaImporto,
    riscattoLaureaTipo:
      extraction.riscattoLaureaTipo ?? profile.riscattoLaureaTipo,
    speseSanitarie: extraction.speseSanitarie ?? profile.speseSanitarie,
    altreSpeseDetraibili19:
      extraction.altreSpeseDetraibili19 ?? profile.altreSpeseDetraibili19,
    detrazioniDirette730:
      extraction.detrazioniDirette730 ?? profile.detrazioniDirette730,
    altriRedditiImponibiliIrpef:
      extraction.altriRedditiImponibiliIrpef ?? profile.altriRedditiImponibiliIrpef,
    aliquotaInpsDipendente:
      extraction.aliquotaInpsDipendente ?? profile.aliquotaInpsDipendente,
  };
}

