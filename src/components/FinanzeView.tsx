import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Landmark,
  Pencil,
  PiggyBank,
  ReceiptText,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  computeFinanze,
  createDefaultFinanzeData,
  formatEuro,
  formatPercent,
  formatSignedEuro,
  type FinanzeCedolinoRow,
  type FinanzeConguaglio,
  type FinanzeInputs,
  type FinanzeWorkbookData,
  type SiNoChoice,
  type TipologiaRiscattoLaurea,
} from '../utils/finanzeEngine';
import { downloadFinanzeXlsx } from '../utils/finanzeXlsxExport';

type FinanzeSheetTab = 'riepilogo' | 'cedolini' | 'fondo';

interface FinanzeViewProps {
  data: FinanzeWorkbookData;
  onChangeData: (next: FinanzeWorkbookData) => void;
  onNotify?: (message: string) => void;
}

/** Numeric input accepting both Italian comma and dot decimals, committing cleanly on change/blur. */
const NumericCellInput: React.FC<{
  value: number;
  suffix?: '€' | '%';
  isPercentDecimal?: boolean;
  min?: number;
  max?: number;
  ariaLabel: string;
  compact?: boolean;
  onCommit: (next: number) => void;
}> = ({
  value,
  suffix = '€',
  isPercentDecimal = false,
  min = 0,
  max,
  ariaLabel,
  compact = false,
  onCommit,
}) => {
  const displayVal = isPercentDecimal ? +(value * 100).toFixed(4) : +value.toFixed(4);
  const [draft, setDraft] = useState<string>(() =>
    Number.isFinite(displayVal) ? String(displayVal).replace('.', ',') : '0'
  );
  const [focused, setFocused] = useState(false);

  const shown = focused
    ? draft
    : Number.isFinite(displayVal)
      ? displayVal.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : '0,00';

  const parseValue = (raw: string): number | null => {
    const cleaned = raw.trim().replace(/\s+/g, '').replace(/\./g, '').replace(',', '.');
    if (cleaned === '' || cleaned === '-' || cleaned === '.') return 0;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return null;
    const converted = isPercentDecimal ? n / 100 : n;
    let clamped = converted;
    if (typeof min === 'number') clamped = Math.max(min, clamped);
    if (typeof max === 'number') clamped = Math.min(max, clamped);
    return clamped;
  };

  const handleChange = (raw: string) => {
    setDraft(raw);
    const parsed = parseValue(raw);
    if (parsed !== null) {
      onCommit(parsed);
    }
  };

  return (
    <div className={`finanze-num-input-wrap ${compact ? 'compact' : ''}`}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        className="finanze-num-input"
        value={shown}
        onFocus={(e) => {
          setFocused(true);
          const rawStr = Number.isFinite(displayVal) ? String(displayVal).replace('.', ',') : '0';
          setDraft(rawStr);
          requestAnimationFrame(() => e.target.select());
        }}
        onBlur={() => {
          setFocused(false);
          const parsed = parseValue(draft);
          if (parsed !== null) onCommit(parsed);
        }}
        onChange={(e) => handleChange(e.target.value)}
      />
      {suffix && <span className="finanze-num-suffix">{suffix}</span>}
    </div>
  );
};

export const FinanzeView: React.FC<FinanzeViewProps> = ({ data, onChangeData, onNotify }) => {
  const [activeSheet, setActiveSheet] = useState<FinanzeSheetTab>('riepilogo');
  const [editingCedolini, setEditingCedolini] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const computed = useMemo(() => computeFinanze(data), [data]);
  const { inputs, cedolini, conguaglio } = data;
  const { cedoliniTotals, fondoPensione } = computed;

  const updateInput = <K extends keyof FinanzeInputs>(key: K, value: FinanzeInputs[K]) => {
    onChangeData({
      ...data,
      inputs: {
        ...data.inputs,
        [key]: value,
      },
    });
  };

  const updateCedolino = <K extends keyof FinanzeCedolinoRow>(
    rowIndex: number,
    key: K,
    value: FinanzeCedolinoRow[K]
  ) => {
    const nextRows = data.cedolini.map((row, i) =>
      i === rowIndex ? { ...row, [key]: value } : row
    );
    onChangeData({
      ...data,
      cedolini: nextRows,
    });
  };

  const updateConguaglio = <K extends keyof FinanzeConguaglio>(
    key: K,
    value: FinanzeConguaglio[K]
  ) => {
    onChangeData({
      ...data,
      conguaglio: {
        ...data.conguaglio,
        [key]: value,
      },
    });
  };

  const handleExportExcel = () => {
    try {
      downloadFinanzeXlsx(data);
      onNotify?.('File Excel (.xlsx) esportato con tutte le formule');
    } catch {
      onNotify?.('Errore durante l’esportazione Excel');
    }
  };

  const handleResetDefaults = () => {
    const fresh = createDefaultFinanzeData();
    onChangeData({
      ...fresh,
      updatedAt: new Date().toISOString(),
    });
    setConfirmReset(false);
    setEditingCedolini(false);
    onNotify?.('Valori predefiniti 2026 ripristinati');
  };

  // Plafond visual saturation percentages for Fondo Pensione progress bar
  const plafondDenom = Math.max(1, fondoPensione.plafondMassimoTotale);
  const dipPct = Math.min(100, (fondoPensione.quotaDipendente / plafondDenom) * 100);
  const azPct = Math.min(100 - dipPct, (fondoPensione.quotaAzienda / plafondDenom) * 100);
  const volPct = Math.min(100 - dipPct - azPct, (fondoPensione.deduzioneEffettivaFP / plafondDenom) * 100);
  const usedTotalPct = Math.min(100, dipPct + azPct + volPct);

  const isRimborso = computed.totaleSaldo730 >= 0;

  return (
    <main className="editor-sheet finanze-view" style={{ flex: 1 }}>
      {/* Material 3 Expressive Header + Sheet Switcher */}
      <div className="finanze-header">
        <div className="finanze-header-top">
          <div className="finanze-title-block">
            <div className="finanze-title-row">
              <div className="finanze-title-icon">
                <Landmark size={20} />
              </div>
              <div>
                <h2>Finanze</h2>
                <p className="finanze-subtitle">
                  Ottimizzatore Fiscale 2026 · Cedolini, Modello 730, Fondo Pensione CRAIPI e Riscatto Laurea
                </p>
              </div>
            </div>
          </div>

          <div className="finanze-header-actions">
            {confirmReset ? (
              <div className="finanze-reset-confirm">
                <span>Ripristinare i dati 2026?</span>
                <button
                  type="button"
                  className="finanze-pill-btn danger"
                  onClick={handleResetDefaults}
                >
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
                title="Ripristina valori originali del file Excel 2026"
              >
                <RotateCcw size={14} />
                <span>Ripristina</span>
              </button>
            )}

            <button
              type="button"
              className="finanze-pill-btn primary"
              onClick={handleExportExcel}
              title="Esporta tutti e 3 i fogli in formato Excel (.xlsx) con formule attive"
            >
              <Download size={15} />
              <span>Esporta Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Expressive 3-Sheet Segmented Bar */}
        <div className="finanze-sheet-tabs" role="tablist" aria-label="Fogli Finanze">
          <button
            type="button"
            role="tab"
            aria-selected={activeSheet === 'riepilogo'}
            className={`finanze-sheet-tab ${activeSheet === 'riepilogo' ? 'active' : ''}`}
            onClick={() => setActiveSheet('riepilogo')}
          >
            <Calculator size={15} />
            <span>Riepilogo e 730</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSheet === 'cedolini'}
            className={`finanze-sheet-tab ${activeSheet === 'cedolini' ? 'active' : ''}`}
            onClick={() => setActiveSheet('cedolini')}
          >
            <ReceiptText size={15} />
            <span>Dettaglio Cedolini</span>
            <span className="finanze-tab-badge">12</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSheet === 'fondo'}
            className={`finanze-sheet-tab ${activeSheet === 'fondo' ? 'active' : ''}`}
            onClick={() => setActiveSheet('fondo')}
          >
            <PiggyBank size={15} />
            <span>Fondo Pensione</span>
          </button>
        </div>
      </div>

      {/* Scrollable Sheet Content */}
      <div className="finanze-scroll-body">
        {/* ==================== SHEET 1: RIEPILOGO E 730 ==================== */}
        {activeSheet === 'riepilogo' && (
          <div className="finanze-sheet-container">
            {/* Hero KPI Strip */}
            <div className="finanze-kpi-grid">
              <div className="finanze-kpi-card">
                <span className="finanze-kpi-label">Reddito Complessivo (incl. altri)</span>
                <strong className="finanze-kpi-value">{formatEuro(computed.redditoComplessivo)}</strong>
                <span className="finanze-kpi-meta">
                  Aliquota marginale: {formatPercent(computed.aliquotaMarginale)}
                </span>
              </div>

              <div className="finanze-kpi-card">
                <span className="finanze-kpi-label">Deducibile Residuo FP (Max)</span>
                <strong className="finanze-kpi-value">{formatEuro(fondoPensione.bonificoMaxResiduo)}</strong>
                <div className="finanze-kpi-meta-row">
                  <span className="finanze-kpi-meta">
                    Plafond: {formatEuro(fondoPensione.plafondMassimoTotale)}
                  </span>
                  {fondoPensione.bonificoMaxResiduo > 0 &&
                    Math.abs(inputs.versamentoVolontarioFP - fondoPensione.bonificoMaxResiduo) > 0.01 && (
                      <button
                        type="button"
                        className="finanze-inline-chip"
                        onClick={() =>
                          updateInput(
                            'versamentoVolontarioFP',
                            Math.round(fondoPensione.bonificoMaxResiduo * 100) / 100
                          )
                        }
                      >
                        Satura
                      </button>
                    )}
                </div>
              </div>

              <div className="finanze-kpi-card accent">
                <span className="finanze-kpi-label">Risparmio Fiscale (FP + Riscatto)</span>
                <strong className="finanze-kpi-value">{formatEuro(computed.risparmioFiscaleTotale)}</strong>
                <span className="finanze-kpi-meta">
                  Recupero effettivo: {formatPercent(computed.recuperoPercentuale)}
                </span>
              </div>

              <div className={`finanze-kpi-card ${isRimborso ? 'positive' : 'negative'}`}>
                <span className="finanze-kpi-label">Esito Stimato 730</span>
                <strong className="finanze-kpi-value">{formatSignedEuro(computed.totaleSaldo730)}</strong>
                <span className={`finanze-esito-pill ${isRimborso ? 'credit' : 'debit'}`}>
                  {isRimborso ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                  {computed.esitoFinale730}
                </span>
              </div>
            </div>

            {/* Section 1: Editable Input Fields (D9..D22) */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">1</span>
                  <div>
                    <h3>Campi di Input Modificabili</h3>
                    <p>Modifica qualsiasi importo o opzione: tutte le formule e i fogli si aggiornano in tempo reale.</p>
                  </div>
                </div>
              </div>

              <div className="finanze-inputs-list">
                {/* D9 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Versamento Volontario Extra al Fondo Pensione (€)</label>
                    <span>Deducibile entro plafond residuo 5.300 € (Rigo E27 col. 2)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Versamento Volontario Extra al Fondo Pensione"
                    value={inputs.versamentoVolontarioFP}
                    onCommit={(v) => updateInput('versamentoVolontarioFP', v)}
                  />
                </div>

                {/* D10 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Tipologia Riscatto Laurea</label>
                    <span>Seleziona &apos;Riscatto Laurea Ordinario&apos;, &apos;Riscatto Laurea Agevolato&apos; o &apos;Nessuno&apos;</span>
                  </div>
                  <select
                    aria-label="Tipologia Riscatto Laurea"
                    className="finanze-select"
                    value={inputs.tipologiaRiscattoLaurea}
                    onChange={(e) =>
                      updateInput('tipologiaRiscattoLaurea', e.target.value as TipologiaRiscattoLaurea)
                    }
                  >
                    <option value="Nessuno">Nessuno</option>
                    <option value="Riscatto Laurea Ordinario">Riscatto Laurea Ordinario</option>
                    <option value="Riscatto Laurea Agevolato">Riscatto Laurea Agevolato</option>
                  </select>
                </div>

                {/* D11 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Importo Riscatto Laurea versato nell&apos;anno (€)</label>
                    <span>Deducibile al 100% per cassa nell&apos;anno (Rigo E21, senza limite dei 5.300 €)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Importo Riscatto Laurea versato nell'anno"
                    value={inputs.importoRiscattoLaurea}
                    onCommit={(v) => updateInput('importoRiscattoLaurea', v)}
                  />
                </div>

                {/* D12 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Altri Redditi Imponibili IRPEF (€)</label>
                    <span>Es. 2ª tranche borsa Unical (4.500 € / 1,085 = 4.147,47 € lordo percipiente)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Altri Redditi Imponibili IRPEF"
                    value={inputs.altriRedditiImponibili}
                    onCommit={(v) => updateInput('altriRedditiImponibili', v)}
                  />
                </div>

                {/* D13 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Ritenute IRPEF già subite su Altri Redditi (€)</label>
                    <span>Es. IRPEF 23% già trattenuta sulla 2ª tranche borsa (4.147,47 × 0,23)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Ritenute IRPEF già subite su Altri Redditi"
                    value={inputs.ritenuteIrpefAltriRedditi}
                    onCommit={(v) => updateInput('ritenuteIrpefAltriRedditi', v)}
                  />
                </div>

                {/* D14 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Addizionale Regionale già subita su Altri Redditi (€)</label>
                    <span>Es. Addizionale Regionale 1,23% trattenuta sulla 2ª tranche borsa</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Addizionale Regionale già subita su Altri Redditi"
                    value={inputs.addizionaleRegionaleAltriRedditi}
                    onCommit={(v) => updateInput('addizionaleRegionaleAltriRedditi', v)}
                  />
                </div>

                {/* D15 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Addizionale Comunale già subita su Altri Redditi (€)</label>
                    <span>Eventuale addizionale comunale trattenuta su altri redditi/CU</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Addizionale Comunale già subita su Altri Redditi"
                    value={inputs.addizionaleComunaleAltriRedditi}
                    onCommit={(v) => updateInput('addizionaleComunaleAltriRedditi', v)}
                  />
                </div>

                {/* D16 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Spese Sanitarie Totali nell&apos;anno (€)</label>
                    <span>Detrazione 19% sulla parte che supera 129,11 € (Rigo E1)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Spese Sanitarie Totali nell'anno"
                    value={inputs.speseSanitarieTotali}
                    onCommit={(v) => updateInput('speseSanitarieTotali', v)}
                  />
                </div>

                {/* D17 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Altre Spese Detraibili al 19% (€)</label>
                    <span>Es. abbonamento trasporto pubblico max 250 €, palestra/sport, interessi mutuo</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Altre Spese Detraibili al 19%"
                    value={inputs.altreSpeseDetraibili19}
                    onCommit={(v) => updateInput('altreSpeseDetraibili19', v)}
                  />
                </div>

                {/* D18 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Detrazioni Dirette in 730 (€)</label>
                    <span>Es. quota annua affitto giovani, ristrutturazioni edilizie, mobili</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Detrazioni Dirette in 730"
                    value={inputs.detrazioniDirette730}
                    onCommit={(v) => updateInput('detrazioniDirette730', v)}
                  />
                </div>

                {/* D19 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Limite ordinario annuo deducibile FP (dal 2026) (€)</label>
                    <span>Plafond ordinario Fondo Pensione 2026 (esclude TFR)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Limite ordinario annuo deducibile FP"
                    value={inputs.limiteOrdinarioFP}
                    onCommit={(v) => updateInput('limiteOrdinarioFP', v)}
                  />
                </div>

                {/* D20 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Extra-deducibilità giovani (1ª occupazione post 2007)?</label>
                    <span>Seleziona &apos;Sì&apos; solo dal 6° al 25° anno di adesione</span>
                  </div>
                  <div className="finanze-segmented-bool" role="group" aria-label="Extra-deducibilità giovani">
                    {(['No', 'Sì'] as SiNoChoice[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        className={`finanze-seg-opt ${inputs.extraDeducibilitaGiovani === opt ? 'active' : ''}`}
                        onClick={() => updateInput('extraDeducibilitaGiovani', opt)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* D21 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Extra-plafond FP utilizzabile quest&apos;anno (max 2.650 €)</label>
                    <span>Eventuale quota extra recuperabile se &apos;Sì&apos; sopra</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Extra-plafond FP utilizzabile quest'anno"
                    value={inputs.extraPlafondFP}
                    onCommit={(v) => updateInput('extraPlafondFP', v)}
                  />
                </div>

                {/* D22 */}
                <div className="finanze-input-row">
                  <div className="finanze-input-info">
                    <label>Aliquota Contributi INPS Dipendente</label>
                    <span>Standard lavoratori dipendenti: 9,19% (valore di default)</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Aliquota Contributi INPS Dipendente"
                    value={inputs.aliquotaInpsDipendente}
                    suffix="%"
                    isPercentDecimal
                    min={0}
                    max={1}
                    onCommit={(v) => updateInput('aliquotaInpsDipendente', v)}
                  />
                </div>
              </div>
            </section>

            {/* Section 2: Ottimizzazione Deducibilità */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">2</span>
                  <div>
                    <h3>Ottimizzazione Deducibilità: Quanto ti conviene versare quest&apos;anno?</h3>
                    <p>Impatto immediato delle deduzioni (Fondo Pensione Volontario + Riscatto Laurea) su IRPEF e addizionali.</p>
                  </div>
                </div>
                <TrendingUp size={18} className="finanze-card-icon" />
              </div>

              <div className="finanze-kv-table">
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>Quota di Reddito attualmente nello Scaglione 33% (&gt; 28.000 €)</strong>
                    <span>Versare fino a questo importo ti fa recuperare il 33% di IRPEF + addizionali!</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(computed.quotaInScaglione33)}</strong>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Quota deducibile stimata oggi (FP Volontario + Riscatto Laurea)</strong>
                    <span>Somma delle deduzioni inserite (se tipologia riscatto ≠ &apos;Nessuno&apos;)</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(computed.quotaDeducibileTotale)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Risparmio IRPEF stimato sulle deduzioni inserite</strong>
                    <span>Differenza IRPEF lorda prima e dopo le deduzioni</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(computed.risparmioIrpef)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>
                      Risparmio Addizionali Reg. + Com. stimato (~{formatPercent(computed.aliquotaAddizionaliEffettiva)})
                    </strong>
                    <span>Quota proporzionale sulle addizionali locali</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(computed.risparmioAddizionali)}</span>
                </div>
                <div className="finanze-kv-row positive-band">
                  <div>
                    <strong>RISPARMIO FISCALE TOTALE STIMATO (IRPEF + ADDIZIONALI)</strong>
                    <span>Quanto recuperi in tasse grazie alle deduzioni inserite quest&apos;anno</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(computed.risparmioFiscaleTotale)}</strong>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Recupero % effettivo su ogni € dedotto</strong>
                    <span>Rendimento fiscale immediato nel 730</span>
                  </div>
                  <strong className="finanze-kv-val">{formatPercent(computed.recuperoPercentuale)}</strong>
                </div>
              </div>
            </section>

            {/* Section 3: Ricostruzione Imponibile IRPEF e Scaglioni 2026 */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">3</span>
                  <div>
                    <h3>Ricostruzione Imponibile IRPEF e Scaglioni 2026</h3>
                    <p>Dal reddito dei cedolini al reddito imponibile netto con aliquote 2026 (23% / 33% / 43%).</p>
                  </div>
                </div>
              </div>

              <div className="finanze-kv-table">
                <div className="finanze-kv-row">
                  <div>
                    <strong>Imponibile IRPEF Totale da Cedolini (Conguaglio Dic. incl. 14ª)</strong>
                    <span>Dal foglio Dettaglio Cedolini (cella H17)</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(computed.imponibileCedolini)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>(+) Altri Redditi Imponibili IRPEF inseriti</strong>
                    <span>Da Sezione 1 sopra</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(computed.altriRedditi)}</span>
                </div>
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>REDDITO COMPLESSIVO ANNUO</strong>
                    <span>Base per il calcolo di detrazioni lavoro dipendente e taglio cuneo</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(computed.redditoComplessivo)}</strong>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>(-) Deduzione Versamento Volontario Fondo Pensione</strong>
                    <span>Entro il plafond residuo (dal foglio Fondo Pensione)</span>
                  </div>
                  <span className="finanze-kv-val">-{formatEuro(computed.deduzioneFPVolontario)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>(-) Deduzione Riscatto Laurea / Agevolato</strong>
                    <span>Deducibilità integrale dal reddito complessivo (Rigo E21)</span>
                  </div>
                  <span className="finanze-kv-val">-{formatEuro(computed.deduzioneRiscattoLaurea)}</span>
                </div>
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>REDDITO IMPONIBILE IRPEF NETTO (BASE SCAGLIONI)</strong>
                    <span>Su questo importo si applicano le aliquote IRPEF 2026</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(computed.redditoImponibileNetto)}</strong>
                </div>
              </div>

              <div className="finanze-table-scroll">
                <table className="finanze-table">
                  <thead>
                    <tr>
                      <th>Scaglione IRPEF 2026</th>
                      <th className="num">Da (€)</th>
                      <th className="num">Fino a (€)</th>
                      <th className="num">Aliquota</th>
                      <th className="num">Imponibile (€)</th>
                      <th className="num">IRPEF Lorda (€)</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {computed.scaglioni.map((sc) => (
                      <tr key={sc.label}>
                        <td className="strong">{sc.label}</td>
                        <td className="num">{sc.da.toLocaleString('it-IT')}</td>
                        <td className="num">{sc.finoA >= 999999999 ? '∞' : sc.finoA.toLocaleString('it-IT')}</td>
                        <td className="num">{formatPercent(sc.aliquota)}</td>
                        <td className="num">{formatEuro(sc.imponibile)}</td>
                        <td className="num strong">{formatEuro(sc.irpefLorda)}</td>
                        <td className="subtle">{sc.note}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3} className="strong">TOTALE IRPEF LORDA CALCOLATA</td>
                      <td className="num strong">{formatPercent(computed.aliquotaMarginale)}</td>
                      <td className="num strong">{formatEuro(computed.totaleImponibileScaglioni)}</td>
                      <td className="num strong">{formatEuro(computed.totaleIrpefLorda)}</td>
                      <td className="subtle">Aliquota marginale attuale</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {/* Section 4: Calcolo Conguaglio 730 */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">4</span>
                  <div>
                    <h3>Calcolo Conguaglio 730</h3>
                    <p>Confronto tra imposte dovute annue e imposte già trattenute nei cedolini + altri redditi.</p>
                  </div>
                </div>
              </div>

              {/* Detrazioni breakdown chips */}
              <div className="finanze-detrazioni-strip">
                <div className="finanze-detr-pill">
                  <span>Detr. Lavoro Dipendente</span>
                  <strong>{formatEuro(computed.detrazioneLavoroDipendente)}</strong>
                </div>
                <div className="finanze-detr-pill">
                  <span>Ulteriore detr. 25-35k</span>
                  <strong>{formatEuro(computed.ulterioreDetrazione25_35k)}</strong>
                </div>
                <div className="finanze-detr-pill">
                  <span>Taglio Cuneo 20-40k</span>
                  <strong>{formatEuro(computed.taglioCuneo20_40k)}</strong>
                </div>
                <div className="finanze-detr-pill">
                  <span>Detrazioni Spese 730 (19% + dir.)</span>
                  <strong>{formatEuro(computed.detrazioniSpese730)}</strong>
                </div>
              </div>

              <div className="finanze-table-scroll">
                <table className="finanze-table">
                  <thead>
                    <tr>
                      <th>Imposta</th>
                      <th className="num">Dovuto Annuo (€)</th>
                      <th className="num">Già Trattenuto (€)</th>
                      <th className="num">Saldo 730 (+Cred/-Deb)</th>
                      <th>Esito</th>
                      <th>Note / Fonte</th>
                    </tr>
                  </thead>
                  <tbody>
                    {computed.righeConguaglio.map((row) => (
                      <tr key={row.label}>
                        <td className="strong">{row.label}</td>
                        <td className="num">{formatEuro(row.dovutoAnnuo)}</td>
                        <td className="num">{formatEuro(row.giaTrattenuto)}</td>
                        <td className={`num strong ${row.saldo730 >= 0 ? 'txt-credit' : 'txt-debit'}`}>
                          {formatSignedEuro(row.saldo730)}
                        </td>
                        <td>
                          <span className={`finanze-esito-pill ${row.saldo730 >= 0 ? 'credit' : 'debit'}`}>
                            {row.esito}
                          </span>
                        </td>
                        <td className="subtle">{row.note}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="strong">TOTALE IMPOSTE E SALDO 730</td>
                      <td className="num strong">{formatEuro(computed.totaleDovutoAnnuo)}</td>
                      <td className="num strong">{formatEuro(computed.totaleGiaTrattenuto)}</td>
                      <td className={`num strong ${isRimborso ? 'txt-credit' : 'txt-debit'}`}>
                        {formatSignedEuro(computed.totaleSaldo730)}
                      </td>
                      <td>
                        <span className={`finanze-esito-pill ${isRimborso ? 'credit' : 'debit'}`}>
                          {computed.esitoFinale730}
                        </span>
                      </td>
                      <td className="subtle">Positivo = rimborso in busta paga; Negativo = da versare</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ==================== SHEET 2: DETTAGLIO CEDOLINI ==================== */}
        {activeSheet === 'cedolini' && (
          <div className="finanze-sheet-container">
            <div className="finanze-kpi-grid">
              <div className="finanze-kpi-card">
                <span className="finanze-kpi-label">RAL Media 12 Mesi</span>
                <strong className="finanze-kpi-value">{formatEuro(cedoliniTotals.ralMedia)}</strong>
                <span className="finanze-kpi-meta">Media colonne B4:B15</span>
              </div>
              <div className="finanze-kpi-card">
                <span className="finanze-kpi-label">Totale Competenze 2026</span>
                <strong className="finanze-kpi-value">{formatEuro(cedoliniTotals.totaleCompetenze)}</strong>
                <span className="finanze-kpi-meta">Somma 12 cedolini</span>
              </div>
              <div className="finanze-kpi-card accent">
                <span className="finanze-kpi-label">Netto Pagato Totale</span>
                <strong className="finanze-kpi-value">{formatEuro(cedoliniTotals.nettoPagatoBusta)}</strong>
                <span className="finanze-kpi-meta">
                  Media mensile: {formatEuro(cedoliniTotals.nettoPagatoBusta / Math.max(1, cedolini.length))}
                </span>
              </div>
              <div className="finanze-kpi-card">
                <span className="finanze-kpi-label">IRPEF Netta Conguaglio (K17)</span>
                <strong className="finanze-kpi-value">{formatEuro(cedoliniTotals.conguaglioIrpefNetta)}</strong>
                <span className="finanze-kpi-meta">
                  Imp. Dic.: {formatEuro(conguaglio.imponibileIrpef)}
                </span>
              </div>
            </div>

            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <div>
                    <h3>Dettaglio Mensile dei 12 Cedolini 2026</h3>
                    <p>
                      Tutti gli importi in Euro. Attiva «Modifica cedolini» per aggiornare singole mensilità o il conguaglio ufficiale di dicembre.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className={`finanze-pill-btn ${editingCedolini ? 'primary' : 'tonal'}`}
                  onClick={() => setEditingCedolini((v) => !v)}
                >
                  <Pencil size={13} />
                  <span>{editingCedolini ? 'Fine modifica' : 'Modifica cedolini'}</span>
                </button>
              </div>

              <div className="finanze-table-scroll">
                <table className="finanze-table finanze-cedolini-table">
                  <thead>
                    <tr>
                      <th className="sticky-col">Mese</th>
                      <th className="num">RAL in Vigore</th>
                      <th className="num">Tot. Competenze</th>
                      <th className="num">Contrib. Prev. Dip.</th>
                      <th className="num">Imp. Prev. 4IAE</th>
                      <th className="num">FP Dip. CRAIPI</th>
                      <th className="num">FP Az. CRAIPI</th>
                      <th className="num">Imp. IRPEF Mese</th>
                      <th className="num">IRPEF Lorda</th>
                      <th className="num">Detrazioni</th>
                      <th className="num">IRPEF Netta</th>
                      <th className="num">IRPEF 14ª (84BE)</th>
                      <th className="num">Add. Reg. AP</th>
                      <th className="num">Add. Com. AP</th>
                      <th className="num">Add. Com. Accto</th>
                      <th className="num">Netto Busta</th>
                      <th>Note Cedolino</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cedolini.map((row, idx) => {
                      const numField = (key: Exclude<keyof FinanzeCedolinoRow, 'mese' | 'noteCedolino'>, label: string) =>
                        editingCedolini ? (
                          <NumericCellInput
                            compact
                            suffix="€"
                            ariaLabel={`${row.mese} ${label}`}
                            value={row[key]}
                            onCommit={(v) => updateCedolino(idx, key, v)}
                          />
                        ) : (
                          formatEuro(row[key])
                        );

                      return (
                        <tr key={row.mese}>
                          <td className="sticky-col strong">{row.mese}</td>
                          <td className="num">{numField('ralInVigore', 'RAL')}</td>
                          <td className="num">{numField('totaleCompetenze', 'Totale Competenze')}</td>
                          <td className="num">{numField('contribPrevDip', 'Contrib. Prev.')}</td>
                          <td className="num">{numField('imponibilePrev4IAE', 'Imponibile Prev.')}</td>
                          <td className="num">{numField('fpDipCraipi', 'FP Dip.')}</td>
                          <td className="num">{numField('fpAziendaCraipi', 'FP Azienda')}</td>
                          <td className="num">{numField('imponibileIrpefMese', 'Imp. IRPEF')}</td>
                          <td className="num">{numField('irpefLordaMese', 'IRPEF Lorda')}</td>
                          <td className="num">{numField('detrazioniMese', 'Detrazioni')}</td>
                          <td className="num">{numField('irpefNettaMese', 'IRPEF Netta')}</td>
                          <td className="num">{numField('irpefDistinta14a', 'IRPEF 14a')}</td>
                          <td className="num">{numField('addRegAP', 'Add. Reg.')}</td>
                          <td className="num">{numField('addComAP', 'Add. Com.')}</td>
                          <td className="num">{numField('addComAccto', 'Add. Com. Accto')}</td>
                          <td className="num strong">{numField('nettoPagatoBusta', 'Netto Busta')}</td>
                          <td className="subtle">
                            {editingCedolini ? (
                              <input
                                type="text"
                                className="finanze-note-input"
                                value={row.noteCedolino}
                                aria-label={`Note ${row.mese}`}
                                onChange={(e) => updateCedolino(idx, 'noteCedolino', e.target.value)}
                              />
                            ) : (
                              row.noteCedolino
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="sticky-col strong">SOMMA / MEDIA 12 MESI</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.ralMedia)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.totaleCompetenze)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.contribPrevDip)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.imponibilePrev4IAE)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.fpDipCraipi)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.fpAziendaCraipi)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.imponibileIrpefMese)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.irpefLordaMese)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.detrazioniMese)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.irpefNettaMese)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.irpefDistinta14a)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.addRegAP)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.addComAP)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.addComAccto)}</td>
                      <td className="num strong">{formatEuro(cedoliniTotals.nettoPagatoBusta)}</td>
                      <td className="subtle">RAL è media; le altre colonne sono somme</td>
                    </tr>
                    <tr className="finanze-conguaglio-row">
                      <td className="sticky-col strong">CONGUAGLIO UFFICIALE DIC. (incl. 14ª)</td>
                      <td colSpan={6} className="subtle">—</td>
                      <td className="num strong">
                        {editingCedolini ? (
                          <NumericCellInput
                            compact
                            ariaLabel="Conguaglio Imponibile IRPEF"
                            value={conguaglio.imponibileIrpef}
                            onCommit={(v) => updateConguaglio('imponibileIrpef', v)}
                          />
                        ) : (
                          formatEuro(conguaglio.imponibileIrpef)
                        )}
                      </td>
                      <td className="num strong">
                        {editingCedolini ? (
                          <NumericCellInput
                            compact
                            ariaLabel="Conguaglio IRPEF Lorda"
                            value={conguaglio.irpefLorda}
                            onCommit={(v) => updateConguaglio('irpefLorda', v)}
                          />
                        ) : (
                          formatEuro(conguaglio.irpefLorda)
                        )}
                      </td>
                      <td className="num strong">
                        {editingCedolini ? (
                          <NumericCellInput
                            compact
                            ariaLabel="Conguaglio Detrazioni"
                            value={conguaglio.detrazioni}
                            onCommit={(v) => updateConguaglio('detrazioni', v)}
                          />
                        ) : (
                          formatEuro(conguaglio.detrazioni)
                        )}
                      </td>
                      <td className="num strong">{formatEuro(cedoliniTotals.conguaglioIrpefNetta)}</td>
                      <td className="num">—</td>
                      <td className="num strong">
                        {editingCedolini ? (
                          <NumericCellInput
                            compact
                            ariaLabel="Conguaglio Addizionale Regionale"
                            value={conguaglio.addRegionale}
                            onCommit={(v) => updateConguaglio('addRegionale', v)}
                          />
                        ) : (
                          formatEuro(conguaglio.addRegionale)
                        )}
                      </td>
                      <td className="num strong">
                        {editingCedolini ? (
                          <NumericCellInput
                            compact
                            ariaLabel="Conguaglio Addizionale Comunale"
                            value={conguaglio.addComunale}
                            onCommit={(v) => updateConguaglio('addComunale', v)}
                          />
                        ) : (
                          formatEuro(conguaglio.addComunale)
                        )}
                      </td>
                      <td colSpan={2} className="num">—</td>
                      <td className="subtle">{conguaglio.note}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ==================== SHEET 3: FONDO PENSIONE ==================== */}
        {activeSheet === 'fondo' && (
          <div className="finanze-sheet-container">
            {/* Visual Plafond Saturation Card */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <div>
                    <h3>Saturazione Plafond Fondo Pensione CRAIPI 2026</h3>
                    <p>
                      Utilizzo attuale: <strong>{usedTotalPct.toFixed(1).replace('.', ',')}%</strong> del tetto deducibile di{' '}
                      <strong>{formatEuro(fondoPensione.plafondMassimoTotale)}</strong>
                    </p>
                  </div>
                </div>
                <div className="finanze-fp-quick-actions">
                  <button
                    type="button"
                    className="finanze-pill-btn primary"
                    onClick={() =>
                      updateInput(
                        'versamentoVolontarioFP',
                        Math.round(fondoPensione.bonificoMaxResiduo * 100) / 100
                      )
                    }
                  >
                    <Sparkles size={14} />
                    <span>Satura Plafond ({formatEuro(fondoPensione.bonificoMaxResiduo)})</span>
                  </button>
                  {inputs.versamentoVolontarioFP > 0 && (
                    <button
                      type="button"
                      className="finanze-pill-btn tonal"
                      onClick={() => updateInput('versamentoVolontarioFP', 0)}
                    >
                      Azzera volontario
                    </button>
                  )}
                </div>
              </div>

              <div className="finanze-progress-track" aria-label="Progresso saturazione plafond">
                <div className="finanze-progress-seg dip" style={{ width: `${dipPct}%` }} title={`Quota Dipendente: ${formatEuro(fondoPensione.quotaDipendente)}`} />
                <div className="finanze-progress-seg az" style={{ width: `${azPct}%` }} title={`Quota Azienda: ${formatEuro(fondoPensione.quotaAzienda)}`} />
                <div className="finanze-progress-seg vol" style={{ width: `${volPct}%` }} title={`Versamento Volontario deducibile: ${formatEuro(fondoPensione.deduzioneEffettivaFP)}`} />
              </div>

              <div className="finanze-progress-legend">
                <span><i className="dot dip" /> Dipendente: {formatEuro(fondoPensione.quotaDipendente)}</span>
                <span><i className="dot az" /> Azienda: {formatEuro(fondoPensione.quotaAzienda)}</span>
                <span><i className="dot vol" /> Volontario dedotto: {formatEuro(fondoPensione.deduzioneEffettivaFP)}</span>
                <span><i className="dot rem" /> Residuo disponibile: {formatEuro(Math.max(0, fondoPensione.bonificoMaxResiduo - fondoPensione.deduzioneEffettivaFP))}</span>
              </div>

              {fondoPensione.eccedenzaNonDeducibile > 0 && (
                <div className="finanze-warning-banner">
                  <AlertTriangle size={16} />
                  <span>
                    Eccedenza non deducibile di <strong>{formatEuro(fondoPensione.eccedenzaNonDeducibile)}</strong>: va comunicata al fondo entro il 31/12 dell&apos;anno successivo per evitare la doppia tassazione futura.
                  </span>
                </div>
              )}
            </section>

            {/* Section 1: Plafond Massimo Deducibile */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">1</span>
                  <div>
                    <h3>Plafond Massimo Deducibile 2026</h3>
                    <p>Collegato direttamente ai parametri D19–D21 di «Riepilogo e 730».</p>
                  </div>
                </div>
              </div>

              <div className="finanze-kv-table">
                <div className="finanze-kv-row">
                  <div>
                    <strong>Limite ordinario annuo deducibile (dal 2026)</strong>
                    <span>Collegato a &apos;Riepilogo e 730&apos;!D19</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(fondoPensione.limiteOrdinario)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Extra-deducibilità giovani (1ª occupazione post 2007)?</strong>
                    <span>Collegato a &apos;Riepilogo e 730&apos;!D20</span>
                  </div>
                  <span className="finanze-kv-val">{fondoPensione.extraGiovani}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Extra-plafond utilizzabile quest&apos;anno (max 2.650 €)</strong>
                    <span>Collegato a &apos;Riepilogo e 730&apos;!D21</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(fondoPensione.extraPlafondInput)}</span>
                </div>
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>PLAFOND MASSIMO DEDUCIBILE TOTALE</strong>
                    <span>Tetto massimo annuo deducibile</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(fondoPensione.plafondMassimoTotale)}</strong>
                </div>
              </div>
            </section>

            {/* Section 2: Versamenti reali & bonifico residuo */}
            <section className="finanze-card">
              <div className="finanze-card-head">
                <div className="finanze-card-title">
                  <span className="finanze-step-badge">2</span>
                  <div>
                    <h3>Versamenti Reali da Cedolini 2026 e Bonifico Residuo</h3>
                    <p>Calcolato automaticamente dalle colonne F e G del foglio «Dettaglio Cedolini».</p>
                  </div>
                </div>
              </div>

              <div className="finanze-kv-table">
                <div className="finanze-kv-row">
                  <div>
                    <strong>Quota Dipendente (cod. 4DTE, somma 12 cedolini)</strong>
                    <span>1% sull&apos;imponibile previdenziale mensile (già dedotta in busta paga)</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(fondoPensione.quotaDipendente)}</span>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Quota Azienda (cod. 93F2, somma 12 cedolini)</strong>
                    <span>2% a carico azienda (concorre al tetto di 5.300 €)</span>
                  </div>
                  <span className="finanze-kv-val">{formatEuro(fondoPensione.quotaAzienda)}</span>
                </div>
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>TOTALE GIÀ VERSATO IN BUSTA PAGA (DIP. + AZ.)</strong>
                    <span>Tutto il versato reale che occupa il plafond 2026</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(fondoPensione.totaleVersatoBusta)}</strong>
                </div>
                <div className="finanze-kv-row positive-band">
                  <div>
                    <strong>QUANTO MANCA PER SATURARE IL PLAFOND (BONIFICO MAX)</strong>
                    <span>Bonifico volontario massimo deducibile entro il 31/12/2026</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(fondoPensione.bonificoMaxResiduo)}</strong>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Versamento Volontario inserito (da &apos;Riepilogo e 730&apos;!D9)</strong>
                    <span>Modificabile anche direttamente da qui</span>
                  </div>
                  <NumericCellInput
                    ariaLabel="Versamento Volontario Fondo Pensione"
                    value={inputs.versamentoVolontarioFP}
                    onCommit={(v) => updateInput('versamentoVolontarioFP', v)}
                  />
                </div>
                <div className="finanze-kv-row emphasis">
                  <div>
                    <strong>DEDUZIONE EFFETTIVA IN 730 (Quota Volontaria)</strong>
                    <span>Quota che abbatte il tuo imponibile IRPEF nel 730</span>
                  </div>
                  <strong className="finanze-kv-val">{formatEuro(fondoPensione.deduzioneEffettivaFP)}</strong>
                </div>
                <div className="finanze-kv-row">
                  <div>
                    <strong>Eventuale Eccedenza NON Deducibile</strong>
                    <span>Se &gt; 0 €, va comunicata al fondo entro il 31/12 dell&apos;anno successivo</span>
                  </div>
                  <strong className={`finanze-kv-val ${fondoPensione.eccedenzaNonDeducibile > 0 ? 'txt-debit' : ''}`}>
                    {formatEuro(fondoPensione.eccedenzaNonDeducibile)}
                  </strong>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
};
