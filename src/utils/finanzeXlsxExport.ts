import {
  computeFinanze,
  type FinanzeWorkbookData,
} from './finanzeEngine';

// Minimal, zero-dependency, standards-compliant ZIP (STORE) + OOXML .xlsx generator
// Preserves all 3 sheets, live Excel formulas, cached results, styles, merged cells,
// column widths, and dropdown data validations.

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5621, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5621, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

function xmlEsc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Style indices matching styles.xml below
const ST = {
  TEXT: 0,
  BANNER: 1,
  SUBBANNER: 2,
  TBL_HEADER: 3,
  KPI_LABEL: 4,
  KPI_EUR: 5,
  INPUT_EUR: 6,
  INPUT_TEXT: 7,
  INPUT_PCT: 8,
  EUR: 9,
  EUR_ALT: 10,
  EUR_BOLD: 11,
  EUR_GREEN: 12,
  EUR_YELLOW: 13,
  PCT: 14,
  PCT_ALT: 15,
  PCT_BOLD: 16,
  INT: 17,
  INT_ALT: 18,
  TEXT_BOLD: 19,
  TEXT_ALT: 20,
  TEXT_SUBTLE: 21,
  TEXT_SUBTLE_ALT: 22,
  TEXT_BOLD_BAND: 23,
  TEXT_GREEN: 24,
  TEXT_YELLOW: 25,
} as const;

interface CellSpec {
  ref: string;
  s?: number;
  v?: string | number;
  f?: string;
}

function renderCell(c: CellSpec): string {
  const sAttr = c.s !== undefined ? ` s="${c.s}"` : '';
  if (c.f !== undefined) {
    const isStrResult = typeof c.v === 'string';
    const tAttr = isStrResult ? ' t="str"' : '';
    const vTag = c.v !== undefined ? `<v>${isStrResult ? xmlEsc(String(c.v)) : String(c.v)}</v>` : '';
    return `<c r="${c.ref}"${sAttr}${tAttr}><f>${xmlEsc(c.f)}</f>${vTag}</c>`;
  }
  if (typeof c.v === 'number') {
    return `<c r="${c.ref}"${sAttr}><v>${Number.isFinite(c.v) ? c.v : 0}</v></c>`;
  }
  if (typeof c.v === 'string') {
    return `<c r="${c.ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(c.v)}</t></is></c>`;
  }
  return `<c r="${c.ref}"${sAttr}/>`;
}

function buildWorksheetXml(
  rows: Array<{ r: number; ht?: number; cells: CellSpec[] }>,
  colWidths: number[],
  merges: string[],
  validations: Array<{ sqref: string; formula1: string }> = []
): string {
  const colsXml = colWidths
    .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const rowsXml = rows
    .map((row) => {
      const ht = row.ht ? ` ht="${row.ht}" customHeight="1"` : '';
      return `<row r="${row.r}"${ht}>${row.cells.map(renderCell).join('')}</row>`;
    })
    .join('');

  const mergesXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
    : '';

  const dvXml = validations.length
    ? `<dataValidations count="${validations.length}">${validations
        .map(
          (dv) =>
            `<dataValidation type="list" allowBlank="0" showErrorMessage="1" sqref="${dv.sqref}"><formula1>${xmlEsc(dv.formula1)}</formula1></dataValidation>`
        )
        .join('')}</dataValidations>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${mergesXml}
  ${dvXml}
</worksheet>`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/>
    <numFmt numFmtId="165" formatCode="0.00%"/>
    <numFmt numFmtId="166" formatCode="#,##0"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><sz val="9"/><color rgb="FF4B5563"/><name val="Calibri"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF2E5B88"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE6F2FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF7F9FC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD1D5DB"/></left>
      <right style="thin"><color rgb="FFD1D5DB"/></right>
      <top style="thin"><color rgb="FFD1D5DB"/></top>
      <bottom style="thin"><color rgb="FFD1D5DB"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="26">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="0" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="5" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="1" fillId="5" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="6" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="8" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="6" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="1" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="6" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" applyFont="1" applyBorder="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" applyFill="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" applyFont="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="8" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
}

export function buildFinanzeXlsxBytes(data: FinanzeWorkbookData): Uint8Array {
  const c = computeFinanze(data);
  const { inputs, cedolini, conguaglio } = data;

  // --- Sheet 1: Riepilogo e 730 ---
  const sheet1Rows: Array<{ r: number; ht?: number; cells: CellSpec[] }> = [
    { r: 1, ht: 28, cells: [{ ref: 'A1', s: ST.BANNER, v: 'OTTIMIZZATORE FISCALE 2026: FONDO PENSIONE, RISCATTO LAUREA E 730' }] },
    { r: 2, ht: 22, cells: [{ ref: 'A2', s: ST.SUBBANNER, v: 'Tutti i campi modificabili (celle azzurre) sono nella Sezione 1, incluse le ritenute di Addizionale Regionale e Comunale su Altri Redditi.' }] },
    {
      r: 4, ht: 22, cells: [
        { ref: 'A4', s: ST.KPI_LABEL, v: 'REDDITO COMPLESSIVO (INCL. ALTRI)' },
        { ref: 'C4', s: ST.KPI_LABEL, v: 'DEDUCIBILE RESIDUO FP (MAX)' },
        { ref: 'E4', s: ST.KPI_LABEL, v: 'RISPARMIO FISCALE (FP + RISCATTO)' },
        { ref: 'G4', s: ST.KPI_LABEL, v: 'ESITO STIMATO 730 (+CRED / -DEB)' },
      ],
    },
    {
      r: 5, ht: 28, cells: [
        { ref: 'A5', s: ST.KPI_EUR, f: 'D34', v: c.redditoComplessivo },
        { ref: 'C5', s: ST.KPI_EUR, f: "'Fondo Pensione'!B13", v: c.fondoPensione.bonificoMaxResiduo },
        { ref: 'E5', s: ST.KPI_EUR, f: 'D28', v: c.risparmioFiscaleTotale },
        { ref: 'G5', s: ST.KPI_EUR, f: 'E50', v: c.totaleSaldo730 },
      ],
    },
    { r: 7, ht: 24, cells: [{ ref: 'A7', s: ST.BANNER, v: '1. TUTTI I CAMPI DI INPUT MODIFICABILI (CELLE AZZURRE)' }] },
    {
      r: 8, ht: 22, cells: [
        { ref: 'A8', s: ST.TBL_HEADER, v: 'Voce di Input' },
        { ref: 'D8', s: ST.TBL_HEADER, v: 'Valore' },
        { ref: 'E8', s: ST.TBL_HEADER, v: 'Note e Rigo Modello 730' },
      ],
    },
    { r: 9, cells: [{ ref: 'A9', s: ST.TEXT, v: 'Versamento Volontario Extra al Fondo Pensione (€)' }, { ref: 'D9', s: ST.INPUT_EUR, v: inputs.versamentoVolontarioFP }, { ref: 'E9', s: ST.TEXT_SUBTLE, v: 'Deducibile entro plafond residuo 5.300 € (Rigo E27 col. 2)' }] },
    { r: 10, cells: [{ ref: 'A10', s: ST.TEXT_ALT, v: 'Tipologia Riscatto Laurea' }, { ref: 'D10', s: ST.INPUT_TEXT, v: inputs.tipologiaRiscattoLaurea }, { ref: 'E10', s: ST.TEXT_SUBTLE_ALT, v: "Seleziona 'Riscatto Laurea Ordinario', 'Riscatto Laurea Agevolato' o 'Nessuno'" }] },
    { r: 11, cells: [{ ref: 'A11', s: ST.TEXT, v: "Importo Riscatto Laurea versato nell'anno (€)" }, { ref: 'D11', s: ST.INPUT_EUR, v: inputs.importoRiscattoLaurea }, { ref: 'E11', s: ST.TEXT_SUBTLE, v: "Deducibile al 100% per cassa nell'anno (Rigo E21, senza limite dei 5.300 €)" }] },
    { r: 12, cells: [{ ref: 'A12', s: ST.TEXT_ALT, v: 'Altri Redditi Imponibili IRPEF (€)' }, { ref: 'D12', s: ST.INPUT_EUR, v: inputs.altriRedditiImponibili }, { ref: 'E12', s: ST.TEXT_SUBTLE_ALT, v: 'Es. 2ª tranche borsa Unical (4.500 € / 1,085 = 4.147,47 € lordo percipiente)' }] },
    { r: 13, cells: [{ ref: 'A13', s: ST.TEXT, v: 'Ritenute IRPEF già subite su Altri Redditi (€)' }, { ref: 'D13', s: ST.INPUT_EUR, v: inputs.ritenuteIrpefAltriRedditi }, { ref: 'E13', s: ST.TEXT_SUBTLE, v: 'Es. IRPEF 23% già trattenuta sulla 2ª tranche borsa (4.147,47 × 0,23)' }] },
    { r: 14, cells: [{ ref: 'A14', s: ST.TEXT_ALT, v: 'Addizionale Regionale già subita su Altri Redditi (€)' }, { ref: 'D14', s: ST.INPUT_EUR, v: inputs.addizionaleRegionaleAltriRedditi }, { ref: 'E14', s: ST.TEXT_SUBTLE_ALT, v: 'Es. Addizionale Regionale 1,23% trattenuta sulla 2ª tranche borsa' }] },
    { r: 15, cells: [{ ref: 'A15', s: ST.TEXT, v: 'Addizionale Comunale già subita su Altri Redditi (€)' }, { ref: 'D15', s: ST.INPUT_EUR, v: inputs.addizionaleComunaleAltriRedditi }, { ref: 'E15', s: ST.TEXT_SUBTLE, v: 'Eventuale addizionale comunale trattenuta su altri redditi/CU' }] },
    { r: 16, cells: [{ ref: 'A16', s: ST.TEXT_ALT, v: "Spese Sanitarie Totali nell'anno (€)" }, { ref: 'D16', s: ST.INPUT_EUR, v: inputs.speseSanitarieTotali }, { ref: 'E16', s: ST.TEXT_SUBTLE_ALT, v: 'Detrazione 19% sulla parte che supera 129,11 € (Rigo E1)' }] },
    { r: 17, cells: [{ ref: 'A17', s: ST.TEXT, v: 'Altre Spese Detraibili al 19% (€)' }, { ref: 'D17', s: ST.INPUT_EUR, v: inputs.altreSpeseDetraibili19 }, { ref: 'E17', s: ST.TEXT_SUBTLE, v: 'Es. abbonamento trasporto pubblico max 250 €, palestra/sport, interessi mutuo' }] },
    { r: 18, cells: [{ ref: 'A18', s: ST.TEXT_ALT, v: 'Detrazioni Dirette in 730 (€)' }, { ref: 'D18', s: ST.INPUT_EUR, v: inputs.detrazioniDirette730 }, { ref: 'E18', s: ST.TEXT_SUBTLE_ALT, v: 'Es. quota annua affitto giovani, ristrutturazioni edilizie, mobili' }] },
    { r: 19, cells: [{ ref: 'A19', s: ST.TEXT, v: 'Limite ordinario annuo deducibile FP (dal 2026) (€)' }, { ref: 'D19', s: ST.INPUT_EUR, v: inputs.limiteOrdinarioFP }, { ref: 'E19', s: ST.TEXT_SUBTLE, v: 'Plafond ordinario Fondo Pensione 2026 (esclude TFR)' }] },
    { r: 20, cells: [{ ref: 'A20', s: ST.TEXT_ALT, v: 'Extra-deducibilità giovani (1ª occupazione post 2007)?' }, { ref: 'D20', s: ST.INPUT_TEXT, v: inputs.extraDeducibilitaGiovani }, { ref: 'E20', s: ST.TEXT_SUBTLE_ALT, v: "Seleziona 'Sì' solo dal 6° al 25° anno di adesione" }] },
    { r: 21, cells: [{ ref: 'A21', s: ST.TEXT, v: "Extra-plafond FP utilizzabile quest'anno (max 2.650 €)" }, { ref: 'D21', s: ST.INPUT_EUR, v: inputs.extraPlafondFP }, { ref: 'E21', s: ST.TEXT_SUBTLE, v: "Eventuale quota extra recuperabile se 'Sì' sopra" }] },
    { r: 22, cells: [{ ref: 'A22', s: ST.TEXT_ALT, v: 'Aliquota Contributi INPS Dipendente' }, { ref: 'D22', s: ST.INPUT_PCT, v: inputs.aliquotaInpsDipendente }, { ref: 'E22', s: ST.TEXT_SUBTLE_ALT, v: 'Standard lavoratori dipendenti: 9,19% (valore di default)' }] },

    // Section 2
    { r: 23, ht: 24, cells: [{ ref: 'A23', s: ST.BANNER, v: "2. OTTIMIZZAZIONE DEDUCIBILITÀ: QUANTO TI CONVIENE VERSARE QUEST'ANNO?" }] },
    { r: 24, cells: [{ ref: 'A24', s: ST.TEXT_BOLD_BAND, v: 'Quota di Reddito attualmente nello Scaglione 33% (> 28.000 €)' }, { ref: 'D24', s: ST.EUR_BOLD, f: 'MAX(0, D34-28000)', v: c.quotaInScaglione33 }, { ref: 'E24', s: ST.TEXT_BOLD_BAND, v: 'Versare fino a questo importo ti fa recuperare il 33% di IRPEF + addizionali!' }] },
    { r: 25, cells: [{ ref: 'A25', s: ST.TEXT_ALT, v: 'Quota deducibile stimata oggi (FP Volontario + Riscatto Laurea)' }, { ref: 'D25', s: ST.EUR_ALT, f: 'D35+D36', v: c.quotaDeducibileTotale }, { ref: 'E25', s: ST.TEXT_SUBTLE_ALT, v: "Somma delle deduzioni inserite in D9 e D11 (se tipologia <> 'Nessuno')" }] },
    {
      r: 26,
      cells: [
        { ref: 'A26', s: ST.TEXT, v: 'Risparmio IRPEF stimato sulle deduzioni inserite' },
        {
          ref: 'D26',
          s: ST.EUR,
          f: '((MIN(D34,28000)*0.23+MAX(0,MIN(D34,50000)-28000)*0.33+MAX(0,D34-50000)*0.43)-(MIN(D37,28000)*0.23+MAX(0,MIN(D37,50000)-28000)*0.33+MAX(0,D37-50000)*0.43))',
          v: c.risparmioIrpef,
        },
        { ref: 'E26', s: ST.TEXT_SUBTLE, v: 'Differenza IRPEF lorda prima e dopo le deduzioni' },
      ],
    },
    { r: 27, cells: [{ ref: 'A27', s: ST.TEXT_ALT, v: 'Risparmio Addizionali Reg. + Com. stimato (~1,95%)' }, { ref: 'D27', s: ST.EUR_ALT, f: "D25*(('Dettaglio Cedolini'!M17+'Dettaglio Cedolini'!N17)/'Dettaglio Cedolini'!H16)", v: c.risparmioAddizionali }, { ref: 'E27', s: ST.TEXT_SUBTLE_ALT, v: 'Quota proporzionale sulle addizionali locali' }] },
    { r: 28, cells: [{ ref: 'A28', s: ST.TEXT_GREEN, v: 'RISPARMIO FISCALE TOTALE STIMATO (IRPEF + ADDIZIONALI)' }, { ref: 'D28', s: ST.EUR_GREEN, f: 'D26+D27', v: c.risparmioFiscaleTotale }, { ref: 'E28', s: ST.TEXT_GREEN, v: "Quanto recuperi in tasse grazie alle deduzioni inserite quest'anno" }] },
    { r: 29, cells: [{ ref: 'A29', s: ST.TEXT_ALT, v: 'Recupero % effettivo su ogni € dedotto' }, { ref: 'D29', s: ST.PCT_ALT, f: 'IF(D25>0, D28/D25, 0)', v: c.recuperoPercentuale }, { ref: 'E29', s: ST.TEXT_SUBTLE_ALT, v: 'Rendimento fiscale immediato nel 730' }] },

    // Section 3
    { r: 31, ht: 24, cells: [{ ref: 'A31', s: ST.BANNER, v: '3. RICOSTRUZIONE IMPONIBILE IRPEF E SCAGLIONI 2026' }] },
    { r: 32, cells: [{ ref: 'A32', s: ST.TEXT, v: 'Imponibile IRPEF Totale da Cedolini (Conguaglio Dic. incl. 14ª)' }, { ref: 'D32', s: ST.EUR, f: "'Dettaglio Cedolini'!H17", v: c.imponibileCedolini }, { ref: 'E32', s: ST.TEXT_SUBTLE, v: 'Somma 12 mesi ordinari + 14ª giugno' }] },
    { r: 33, cells: [{ ref: 'A33', s: ST.TEXT_ALT, v: '(+) Altri Redditi Imponibili IRPEF inseriti' }, { ref: 'D33', s: ST.EUR_ALT, f: 'D12', v: c.altriRedditi }, { ref: 'E33', s: ST.TEXT_SUBTLE_ALT, v: 'Da Sezione 1 sopra' }] },
    { r: 34, cells: [{ ref: 'A34', s: ST.TEXT_BOLD_BAND, v: 'REDDITO COMPLESSIVO ANNUO' }, { ref: 'D34', s: ST.EUR_BOLD, f: 'D32+D33', v: c.redditoComplessivo }, { ref: 'E34', s: ST.TEXT_BOLD_BAND, v: 'Base per il calcolo di detrazioni lavoro dipendente e taglio cuneo' }] },
    { r: 35, cells: [{ ref: 'A35', s: ST.TEXT_ALT, v: '(-) Deduzione Versamento Volontario Fondo Pensione' }, { ref: 'D35', s: ST.EUR_ALT, f: "'Fondo Pensione'!B15", v: c.deduzioneFPVolontario }, { ref: 'E35', s: ST.TEXT_SUBTLE_ALT, v: 'Entro il plafond residuo fino a 5.300 €' }] },
    { r: 36, cells: [{ ref: 'A36', s: ST.TEXT, v: '(-) Deduzione Riscatto Laurea / Agevolato' }, { ref: 'D36', s: ST.EUR, f: 'IF(D10="Nessuno", 0, D11)', v: c.deduzioneRiscattoLaurea }, { ref: 'E36', s: ST.TEXT_SUBTLE, v: 'Deducibilità integrale dal reddito complessivo (Rigo E21)' }] },
    { r: 37, cells: [{ ref: 'A37', s: ST.TEXT_BOLD_BAND, v: 'REDDITO IMPONIBILE IRPEF NETTO (BASE SCAGLIONI)' }, { ref: 'D37', s: ST.EUR_BOLD, f: 'MAX(0, D34-D35-D36)', v: c.redditoImponibileNetto }, { ref: 'E37', s: ST.TEXT_BOLD_BAND, v: 'Su questo importo si applicano le aliquote IRPEF 2026' }] },

    {
      r: 39, ht: 22, cells: [
        { ref: 'A39', s: ST.TBL_HEADER, v: 'Scaglione IRPEF 2026' },
        { ref: 'C39', s: ST.TBL_HEADER, v: 'Da (€)' },
        { ref: 'D39', s: ST.TBL_HEADER, v: 'Fino a (€)' },
        { ref: 'E39', s: ST.TBL_HEADER, v: 'Aliquota' },
        { ref: 'F39', s: ST.TBL_HEADER, v: 'Imponibile (€)' },
        { ref: 'G39', s: ST.TBL_HEADER, v: 'IRPEF Lorda (€)' },
        { ref: 'H39', s: ST.TBL_HEADER, v: 'Note' },
      ],
    },
    ...c.scaglioni.map((sc, idx) => {
      const r = 40 + idx;
      const alt = idx % 2 === 1;
      return {
        r,
        cells: [
          { ref: `A${r}`, s: alt ? ST.TEXT_ALT : ST.TEXT, v: sc.label },
          { ref: `C${r}`, s: alt ? ST.INT_ALT : ST.INT, v: sc.da },
          { ref: `D${r}`, s: alt ? ST.INT_ALT : ST.INT, v: sc.finoA },
          { ref: `E${r}`, s: alt ? ST.PCT_ALT : ST.PCT, v: sc.aliquota },
          { ref: `F${r}`, s: alt ? ST.EUR_ALT : ST.EUR, f: `MAX(0, MIN($D$37, D${r})-C${r})`, v: sc.imponibile },
          { ref: `G${r}`, s: alt ? ST.EUR_ALT : ST.EUR, f: `F${r}*E${r}`, v: sc.irpefLorda },
          { ref: `H${r}`, s: alt ? ST.TEXT_SUBTLE_ALT : ST.TEXT_SUBTLE, v: sc.note },
        ],
      };
    }),
    {
      r: 43, cells: [
        { ref: 'A43', s: ST.TEXT_BOLD_BAND, v: 'TOTALE IRPEF LORDA CALCOLATA' },
        { ref: 'E43', s: ST.PCT_BOLD, f: 'IF(D37>D41, E42, IF(D37>D40, E41, E40))', v: c.aliquotaMarginale },
        { ref: 'F43', s: ST.EUR_BOLD, f: 'SUM(F40:F42)', v: c.totaleImponibileScaglioni },
        { ref: 'G43', s: ST.EUR_BOLD, f: 'SUM(G40:G42)', v: c.totaleIrpefLorda },
        { ref: 'H43', s: ST.TEXT_BOLD_BAND, v: 'Aliquota marginale attuale in col. E' },
      ],
    },

    // Section 4
    { r: 45, ht: 24, cells: [{ ref: 'A45', s: ST.BANNER, v: '4. CALCOLO CONGUAGLIO 730 (CONFRONTO DOVUTO VS GIÀ TRATTENUTO NEI CEDOLINI + ALTRI REDDITI)' }] },
    {
      r: 46, ht: 22, cells: [
        { ref: 'A46', s: ST.TBL_HEADER, v: 'Imposta' },
        { ref: 'C46', s: ST.TBL_HEADER, v: 'Dovuto Annuo (€)' },
        { ref: 'D46', s: ST.TBL_HEADER, v: 'Già Trattenuto (€)' },
        { ref: 'E46', s: ST.TBL_HEADER, v: 'Saldo 730 (+Cred/-Deb)' },
        { ref: 'F46', s: ST.TBL_HEADER, v: 'Esito' },
        { ref: 'G46', s: ST.TBL_HEADER, v: 'Note / Fonte' },
      ],
    },
    {
      r: 47, cells: [
        { ref: 'A47', s: ST.TEXT, v: c.righeConguaglio[0].label },
        {
          ref: 'C47',
          s: ST.EUR,
          f: 'MAX(0, G43 - (IF(D34<=15000,1955,IF(D34<=28000,1910+1190*(28000-D34)/13000,IF(D34<=50000,1910*(50000-D34)/22000,0)))+IF(AND(D34>25000,D34<=35000),65,0)+IF(AND(D34>20000,D34<=32000),1000,IF(AND(D34>32000,D34<=40000),1000*(40000-D34)/8000,0))) - (MAX(0, D16-129.11)*0.19 + D17*0.19 + D18))',
          v: c.righeConguaglio[0].dovutoAnnuo,
        },
        { ref: 'D47', s: ST.EUR, f: "'Dettaglio Cedolini'!K17 + D13", v: c.righeConguaglio[0].giaTrattenuto },
        { ref: 'E47', s: ST.EUR, f: 'D47-C47', v: c.righeConguaglio[0].saldo730 },
        { ref: 'F47', s: ST.TEXT_BOLD, f: 'IF(E47>=0, "A CREDITO", "A DEBITO")', v: c.righeConguaglio[0].esito },
        { ref: 'G47', s: ST.TEXT_SUBTLE, v: c.righeConguaglio[0].note },
      ],
    },
    {
      r: 48, cells: [
        { ref: 'A48', s: ST.TEXT_ALT, v: c.righeConguaglio[1].label },
        { ref: 'C48', s: ST.EUR_ALT, f: "IF(C47>0, D37*('Dettaglio Cedolini'!M17/'Dettaglio Cedolini'!H16), 0)", v: c.righeConguaglio[1].dovutoAnnuo },
        { ref: 'D48', s: ST.EUR_ALT, f: "'Dettaglio Cedolini'!M17 + D14", v: c.righeConguaglio[1].giaTrattenuto },
        { ref: 'E48', s: ST.EUR_ALT, f: 'D48-C48', v: c.righeConguaglio[1].saldo730 },
        { ref: 'F48', s: ST.TEXT_ALT, f: 'IF(E48>=0, "A CREDITO", "A DEBITO")', v: c.righeConguaglio[1].esito },
        { ref: 'G48', s: ST.TEXT_SUBTLE_ALT, v: c.righeConguaglio[1].note },
      ],
    },
    {
      r: 49, cells: [
        { ref: 'A49', s: ST.TEXT, v: c.righeConguaglio[2].label },
        { ref: 'C49', s: ST.EUR, f: "IF(C47>0, D37*('Dettaglio Cedolini'!N17/'Dettaglio Cedolini'!H16), 0)", v: c.righeConguaglio[2].dovutoAnnuo },
        { ref: 'D49', s: ST.EUR, f: "'Dettaglio Cedolini'!N17 + D15", v: c.righeConguaglio[2].giaTrattenuto },
        { ref: 'E49', s: ST.EUR, f: 'D49-C49', v: c.righeConguaglio[2].saldo730 },
        { ref: 'F49', s: ST.TEXT_BOLD, f: 'IF(E49>=0, "A CREDITO", "A DEBITO")', v: c.righeConguaglio[2].esito },
        { ref: 'G49', s: ST.TEXT_SUBTLE, v: c.righeConguaglio[2].note },
      ],
    },
    {
      r: 50, cells: [
        { ref: 'A50', s: ST.TEXT_BOLD_BAND, v: 'TOTALE IMPOSTE E SALDO 730' },
        { ref: 'C50', s: ST.EUR_BOLD, f: 'SUM(C47:C49)', v: c.totaleDovutoAnnuo },
        { ref: 'D50', s: ST.EUR_BOLD, f: 'SUM(D47:D49)', v: c.totaleGiaTrattenuto },
        { ref: 'E50', s: ST.EUR_BOLD, f: 'SUM(E47:E49)', v: c.totaleSaldo730 },
        { ref: 'F50', s: ST.TEXT_BOLD_BAND, f: 'IF(E50>=0, "RIMBORSO", "DA PAGARE")', v: c.esitoFinale730 },
        { ref: 'G50', s: ST.TEXT_BOLD_BAND, v: 'Positivo = rimborso in busta paga; Negativo = da versare' },
      ],
    },
  ];

  const sheet1Merges = [
    'A1:H1', 'A2:H2',
    'A4:B4', 'C4:D4', 'E4:F4', 'G4:H4',
    'A5:B5', 'C5:D5', 'E5:F5', 'G5:H5',
    'A7:H7', 'A8:C8', 'E8:H8',
    ...Array.from({ length: 14 }, (_, i) => [`A${9 + i}:C${9 + i}`, `E${9 + i}:H${9 + i}`]).flat(),
    'A23:H23',
    ...Array.from({ length: 6 }, (_, i) => [`A${24 + i}:C${24 + i}`, `E${24 + i}:H${24 + i}`]).flat(),
    'A31:H31',
    ...Array.from({ length: 6 }, (_, i) => [`A${32 + i}:C${32 + i}`, `E${32 + i}:H${32 + i}`]).flat(),
    'A39:B39', 'A40:B40', 'A41:B41', 'A42:B42', 'A43:D43',
    'A45:H45', 'A46:B46', 'G46:H46',
    'A47:B47', 'G47:H47', 'A48:B48', 'G48:H48', 'A49:B49', 'G49:H49', 'A50:B50', 'G50:H50',
  ];

  const sheet1Xml = buildWorksheetXml(
    sheet1Rows,
    [22, 18, 16, 18, 16, 16, 16, 28],
    sheet1Merges,
    [
      { sqref: 'D10', formula1: '"Nessuno,Riscatto Laurea Ordinario,Riscatto Laurea Agevolato"' },
      { sqref: 'D20', formula1: '"Sì,No"' },
    ]
  );

  // --- Sheet 2: Dettaglio Cedolini ---
  const headers2 = [
    'Mese', 'RAL in Vigore (€)', 'Totale Competenze (€)', 'Contrib. Prev. Dip. (€)',
    'Imponibile Prev. 4IAE (€)', 'FP Dip. CRAIPI (€)', 'FP Azienda CRAIPI (€)',
    'Imponibile IRPEF Mese (€)', 'IRPEF Lorda Mese (€)', 'Detrazioni Mese (€)',
    'IRPEF Netta Mese (€)', 'IRPEF Distinta 14ª (84BE)', 'Add. Reg. AP (€)',
    'Add. Com. AP (€)', 'Add. Com. Accto (€)', 'Netto Pagato Busta (€)', 'Note Cedolino',
  ];
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];

  const sheet2Rows: Array<{ r: number; ht?: number; cells: CellSpec[] }> = [
    { r: 1, ht: 28, cells: [{ ref: 'A1', s: ST.BANNER, v: 'DETTAGLIO MENSILE DEI 12 CEDOLINI 2026' }] },
    { r: 2, ht: 22, cells: [{ ref: 'A2', s: ST.SUBBANNER, v: "Tutti gli importi sono in Euro. Per modificare i parametri personali, usa la Sezione 1 di 'Riepilogo e 730'." }] },
    { r: 3, ht: 30, cells: headers2.map((h, i) => ({ ref: `${cols[i]}3`, s: ST.TBL_HEADER, v: h })) },
    ...cedolini.map((row, idx) => {
      const r = 4 + idx;
      const alt = idx % 2 === 1;
      const eSt = alt ? ST.EUR_ALT : ST.EUR;
      const vals: Array<number | string> = [
        row.mese, row.ralInVigore, row.totaleCompetenze, row.contribPrevDip,
        row.imponibilePrev4IAE, row.fpDipCraipi, row.fpAziendaCraipi,
        row.imponibileIrpefMese, row.irpefLordaMese, row.detrazioniMese,
        row.irpefNettaMese, row.irpefDistinta14a, row.addRegAP,
        row.addComAP, row.addComAccto, row.nettoPagatoBusta, row.noteCedolino,
      ];
      return {
        r,
        cells: vals.map((v, i) => ({
          ref: `${cols[i]}${r}`,
          s: i === 0 ? (alt ? ST.TEXT_ALT : ST.TEXT_BOLD) : i === 16 ? (alt ? ST.TEXT_SUBTLE_ALT : ST.TEXT_SUBTLE) : eSt,
          v,
        })),
      };
    }),
    {
      r: 16,
      cells: [
        { ref: 'A16', s: ST.TEXT_BOLD_BAND, v: 'SOMMA / MEDIA 12 MESI' },
        { ref: 'B16', s: ST.EUR_BOLD, f: 'AVERAGE(B4:B15)', v: c.cedoliniTotals.ralMedia },
        { ref: 'C16', s: ST.EUR_BOLD, f: 'SUM(C4:C15)', v: c.cedoliniTotals.totaleCompetenze },
        { ref: 'D16', s: ST.EUR_BOLD, f: 'SUM(D4:D15)', v: c.cedoliniTotals.contribPrevDip },
        { ref: 'E16', s: ST.EUR_BOLD, f: 'SUM(E4:E15)', v: c.cedoliniTotals.imponibilePrev4IAE },
        { ref: 'F16', s: ST.EUR_BOLD, f: 'SUM(F4:F15)', v: c.cedoliniTotals.fpDipCraipi },
        { ref: 'G16', s: ST.EUR_BOLD, f: 'SUM(G4:G15)', v: c.cedoliniTotals.fpAziendaCraipi },
        { ref: 'H16', s: ST.EUR_BOLD, f: 'SUM(H4:H15)', v: c.cedoliniTotals.imponibileIrpefMese },
        { ref: 'I16', s: ST.EUR_BOLD, f: 'SUM(I4:I15)', v: c.cedoliniTotals.irpefLordaMese },
        { ref: 'J16', s: ST.EUR_BOLD, f: 'SUM(J4:J15)', v: c.cedoliniTotals.detrazioniMese },
        { ref: 'K16', s: ST.EUR_BOLD, f: 'SUM(K4:K15)', v: c.cedoliniTotals.irpefNettaMese },
        { ref: 'L16', s: ST.EUR_BOLD, f: 'SUM(L4:L15)', v: c.cedoliniTotals.irpefDistinta14a },
        { ref: 'M16', s: ST.EUR_BOLD, f: 'SUM(M4:M15)', v: c.cedoliniTotals.addRegAP },
        { ref: 'N16', s: ST.EUR_BOLD, f: 'SUM(N4:N15)', v: c.cedoliniTotals.addComAP },
        { ref: 'O16', s: ST.EUR_BOLD, f: 'SUM(O4:O15)', v: c.cedoliniTotals.addComAccto },
        { ref: 'P16', s: ST.EUR_BOLD, f: 'SUM(P4:P15)', v: c.cedoliniTotals.nettoPagatoBusta },
        { ref: 'Q16', s: ST.TEXT_BOLD_BAND, v: 'RAL in col. B è media; le altre colonne sono somme' },
      ],
    },
    {
      r: 17,
      cells: [
        { ref: 'A17', s: ST.TEXT_YELLOW, v: 'CONGUAGLIO UFFICIALE DIC. (incl. 14ª)' },
        { ref: 'H17', s: ST.EUR_YELLOW, v: conguaglio.imponibileIrpef },
        { ref: 'I17', s: ST.EUR_YELLOW, v: conguaglio.irpefLorda },
        { ref: 'J17', s: ST.EUR_YELLOW, v: conguaglio.detrazioni },
        { ref: 'K17', s: ST.EUR_YELLOW, f: 'I17-J17', v: c.cedoliniTotals.conguaglioIrpefNetta },
        { ref: 'M17', s: ST.EUR_YELLOW, v: conguaglio.addRegionale },
        { ref: 'N17', s: ST.EUR_YELLOW, v: conguaglio.addComunale },
        { ref: 'Q17', s: ST.TEXT_YELLOW, v: conguaglio.note },
      ],
    },
  ];

  const sheet2Xml = buildWorksheetXml(
    sheet2Rows,
    [20, 15, 15, 14, 15, 13, 14, 15, 14, 14, 14, 14, 13, 13, 13, 15, 38],
    ['A1:Q1', 'A2:Q2']
  );

  // --- Sheet 3: Fondo Pensione ---
  const fp = c.fondoPensione;
  const sheet3Rows: Array<{ r: number; ht?: number; cells: CellSpec[] }> = [
    { r: 1, ht: 28, cells: [{ ref: 'A1', s: ST.BANNER, v: 'ANALISI FONDO PENSIONE CRAIPI 2026 E SATURAZIONE PLAFOND' }] },
    { r: 2, ht: 22, cells: [{ ref: 'A2', s: ST.SUBBANNER, v: "Tutti i parametri modificabili sono collegati alla Sezione 1 del foglio 'Riepilogo e 730'." }] },
    { r: 4, ht: 24, cells: [{ ref: 'A4', s: ST.BANNER, v: "1. PLAFOND MASSIMO DEDUCIBILE 2026 (COLLEGATO A 'Riepilogo e 730')" }] },
    { r: 5, cells: [{ ref: 'A5', s: ST.TEXT, v: 'Limite ordinario annuo deducibile (dal 2026)' }, { ref: 'B5', s: ST.EUR, f: "'Riepilogo e 730'!D19", v: fp.limiteOrdinario }, { ref: 'C5', s: ST.TEXT_SUBTLE, v: "Modificabile in 'Riepilogo e 730'!D19." }] },
    { r: 6, cells: [{ ref: 'A6', s: ST.TEXT_ALT, v: 'Extra-deducibilità giovani (1ª occupazione post 2007)?' }, { ref: 'B6', s: ST.TEXT_ALT, f: "'Riepilogo e 730'!D20", v: fp.extraGiovani }, { ref: 'C6', s: ST.TEXT_SUBTLE_ALT, v: "Modificabile in 'Riepilogo e 730'!D20." }] },
    { r: 7, cells: [{ ref: 'A7', s: ST.TEXT, v: "Extra-plafond utilizzabile quest'anno (max 2.650 €)" }, { ref: 'B7', s: ST.EUR, f: "'Riepilogo e 730'!D21", v: fp.extraPlafondInput }, { ref: 'C7', s: ST.TEXT_SUBTLE, v: "Modificabile in 'Riepilogo e 730'!D21." }] },
    { r: 8, cells: [{ ref: 'A8', s: ST.TEXT_BOLD_BAND, v: 'PLAFOND MASSIMO DEDUCIBILE TOTALE' }, { ref: 'B8', s: ST.EUR_BOLD, f: 'IF(B6="Sì", B5+MIN(2650, B7), B5)', v: fp.plafondMassimoTotale }, { ref: 'C8', s: ST.TEXT_BOLD_BAND, v: 'Tetto massimo annuo deducibile.' }] },
    { r: 9, ht: 24, cells: [{ ref: 'A9', s: ST.BANNER, v: '2. VERSAMENTI REALI DA CEDOLINI 2026 E BONIFICO RESIDUO' }] },
    { r: 10, cells: [{ ref: 'A10', s: ST.TEXT, v: 'Quota Dipendente (cod. 4DTE, somma 12 cedolini)' }, { ref: 'B10', s: ST.EUR, f: "'Dettaglio Cedolini'!F16", v: fp.quotaDipendente }, { ref: 'C10', s: ST.TEXT_SUBTLE, v: "1% sull'imponibile previdenziale mensile (già dedotta in busta paga)." }] },
    { r: 11, cells: [{ ref: 'A11', s: ST.TEXT_ALT, v: 'Quota Azienda (cod. 93F2, somma 12 cedolini)' }, { ref: 'B11', s: ST.EUR_ALT, f: "'Dettaglio Cedolini'!G16", v: fp.quotaAzienda }, { ref: 'C11', s: ST.TEXT_SUBTLE_ALT, v: '2% a carico azienda (concorre al tetto di 5.300 €).' }] },
    { r: 12, cells: [{ ref: 'A12', s: ST.TEXT_BOLD_BAND, v: 'TOTALE GIÀ VERSATO IN BUSTA PAGA (DIP. + AZ.)' }, { ref: 'B12', s: ST.EUR_BOLD, f: 'B10+B11', v: fp.totaleVersatoBusta }, { ref: 'C12', s: ST.TEXT_BOLD_BAND, v: 'Tutto il versato reale che occupa il plafond 2026.' }] },
    { r: 13, cells: [{ ref: 'A13', s: ST.TEXT_GREEN, v: 'QUANTO MANCA PER SATURARE IL PLAFOND (BONIFICO MAX)' }, { ref: 'B13', s: ST.EUR_GREEN, f: 'MAX(0, B8-B12)', v: fp.bonificoMaxResiduo }, { ref: 'C13', s: ST.TEXT_GREEN, v: 'Bonifico volontario massimo deducibile entro il 31/12/2026.' }] },
    { r: 14, cells: [{ ref: 'A14', s: ST.TEXT, v: "Versamento Volontario inserito (da 'Riepilogo e 730'!D9)" }, { ref: 'B14', s: ST.EUR, f: "'Riepilogo e 730'!D9", v: fp.versamentoVolontario }, { ref: 'C14', s: ST.TEXT_SUBTLE, v: "Modificabile in 'Riepilogo e 730'!D9." }] },
    { r: 15, cells: [{ ref: 'A15', s: ST.TEXT_BOLD_BAND, v: 'DEDUZIONE EFFETTIVA IN 730 (Quota Volontaria)' }, { ref: 'B15', s: ST.EUR_BOLD, f: 'MIN(B14, B13)', v: fp.deduzioneEffettivaFP }, { ref: 'C15', s: ST.TEXT_BOLD_BAND, v: 'Quota che abbatte il tuo imponibile IRPEF nel 730.' }] },
    { r: 16, cells: [{ ref: 'A16', s: ST.TEXT, v: 'Eventuale Eccedenza NON Deducibile' }, { ref: 'B16', s: ST.EUR, f: 'MAX(0, B12+B14-B8)', v: fp.eccedenzaNonDeducibile }, { ref: 'C16', s: ST.TEXT_SUBTLE, v: "Se > 0 €, va comunicata al fondo entro il 31/12 dell'anno successivo." }] },
  ];

  const sheet3Merges = [
    'A1:E1', 'A2:E2', 'A4:E4', 'A9:E9',
    ...Array.from({ length: 12 }, (_, i) => `C${5 + i}:E${5 + i}`).filter((m) => !m.startsWith('C9:')),
  ];

  const sheet3Xml = buildWorksheetXml(sheet3Rows, [46, 18, 22, 18, 18], sheet3Merges);

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Riepilogo e 730" sheetId="1" r:id="rId1"/>
    <sheet name="Dettaglio Cedolini" sheetId="2" r:id="rId2"/>
    <sheet name="Fondo Pensione" sheetId="3" r:id="rId3"/>
  </sheets>
  <calcPr fullCalcOnLoad="1"/>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: wbRels },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
    { name: 'xl/worksheets/sheet2.xml', content: sheet2Xml },
    { name: 'xl/worksheets/sheet3.xml', content: sheet3Xml },
  ]);
}

export function downloadFinanzeXlsx(data: FinanzeWorkbookData, filename = 'Finanze_Cedolini_730_e_CRAIPI_2026.xlsx'): void {
  const bytes = buildFinanzeXlsxBytes(data);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
