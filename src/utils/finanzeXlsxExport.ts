/**
 * Generatore nativo OOXML (.xlsx) senza dipendenze esterne per la sezione Finanze semplificata.
 * Esporta 3 fogli puliti:
 *   1. "Dati e RAL Mensile" (con formule Excel reali per RAL annua effettiva e versamenti FP)
 *   2. "Calcolo Fiscale" (i 5 totali principali + dettaglio completo di ogni voce e formula)
 *   3. "Ottimizzazione e Regole" (analisi Fondo Pensione / Riscatto Laurea e regole fiscali applicate)
 */

import {
  computeInputSummary,
  FINANZE_MONTH_NAMES,
  type FinanzeTotalSection,
  type FinanzeYearProfile,
} from './finanzeEngine';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5821, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5821, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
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

  const totalLength = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdx1Based: number): string {
  let n = colIdx1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

interface XlsxCell {
  col: number;
  style?: number;
  value?: string | number;
  formula?: string;
}

interface XlsxRow {
  row: number;
  height?: number;
  cells: XlsxCell[];
}

function buildWorksheetXml(opts: {
  colWidths: number[];
  rows: XlsxRow[];
  merges?: string[];
}): string {
  const colsXml = opts.colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const rowsXml = opts.rows
    .sort((a, b) => a.row - b.row)
    .map((r) => {
      const htAttr = r.height ? ` ht="${r.height}" customHeight="1"` : '';
      const cellsXml = r.cells
        .sort((a, b) => a.col - b.col)
        .map((c) => {
          const ref = `${colLetter(c.col)}${r.row}`;
          const sAttr = c.style ? ` s="${c.style}"` : '';
          if (c.formula) {
            const cached =
              typeof c.value === 'number' && Number.isFinite(c.value)
                ? `<v>${c.value}</v>`
                : typeof c.value === 'string'
                  ? `<v>${escXml(c.value)}</v>`
                  : '';
            const typeAttr = typeof c.value === 'string' ? ' t="str"' : '';
            return `<c r="${ref}"${sAttr}${typeAttr}><f>${escXml(c.formula)}</f>${cached}</c>`;
          }
          if (typeof c.value === 'number' && Number.isFinite(c.value)) {
            return `<c r="${ref}"${sAttr}><v>${c.value}</v></c>`;
          }
          if (typeof c.value === 'string') {
            return `<c r="${ref}"${sAttr} t="inlineStr"><is><t>${escXml(c.value)}</t></is></c>`;
          }
          return `<c r="${ref}"${sAttr}/>`;
        })
        .join('');
      return `<row r="${r.row}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  const mergesXml =
    opts.merges && opts.merges.length > 0
      ? `<mergeCells count="${opts.merges.length}">${opts.merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${mergesXml}
</worksheet>`;
}

/**
 * Style indices:
 * 0: default
 * 1: title banner (navy fill, white bold 14pt)
 * 2: section header (slate fill, bold 11pt)
 * 3: table header (teal fill, white bold)
 * 4: normal text wrap
 * 5: bold label
 * 6: euro amount
 * 7: bold euro amount (total / accent tint)
 * 8: percent
 * 9: integer
 * 10: input euro (light blue fill)
 * 11: credit bold euro (soft green fill)
 */
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.00 &quot;€&quot;;-#,##0.00 &quot;€&quot;;0.00 &quot;€&quot;"/>
    <numFmt numFmtId="165" formatCode="0.00&quot;%&quot;"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF16324F"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCEEFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2F4EA"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border/>
    <border>
      <left style="thin"><color rgb="FFD0D7DE"/></left>
      <right style="thin"><color rgb="FFD0D7DE"/></right>
      <top style="thin"><color rgb="FFD0D7DE"/></top>
      <bottom style="thin"><color rgb="FFD0D7DE"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="1" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="2" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

function buildSheet1Dati(profile: FinanzeYearProfile): string {
  const s = computeInputSummary(profile);
  const rows: XlsxRow[] = [
    {
      row: 1,
      height: 28,
      cells: [{ col: 1, style: 1, value: `FINANZE ${profile.anno} — DATI UTENTE E RAL MENSILE` }],
    },
    {
      row: 3,
      cells: [
        { col: 1, style: 3, value: 'Parametro' },
        { col: 2, style: 3, value: 'Valore inserito' },
        { col: 3, style: 3, value: 'Valore annuo (€)' },
        { col: 4, style: 3, value: 'Note' },
      ],
    },
    {
      row: 4,
      cells: [
        { col: 1, style: 4, value: 'Anno fiscale' },
        { col: 2, style: 9, value: profile.anno },
        { col: 3, style: 4, value: '' },
        { col: 4, style: 4, value: 'Normativa fiscale di riferimento' },
      ],
    },
    {
      row: 5,
      cells: [
        { col: 1, style: 4, value: 'Giorni di lavoro da dipendente' },
        { col: 2, style: 9, value: profile.giorniLavoroDipendente },
        { col: 3, style: 4, value: '' },
        { col: 4, style: 4, value: 'Base per detrazione lavoro dipendente' },
      ],
    },
    {
      row: 6,
      cells: [
        { col: 1, style: 5, value: 'RAL annua effettiva (media 12 mesi)' },
        { col: 2, style: 4, value: 'Media mensile' },
        { col: 3, style: 7, formula: 'SUM(C20:C31)', value: +s.ralAnnuaEffettiva.toFixed(2) },
        { col: 4, style: 4, value: 'Calcolata automaticamente dalla tabella RAL mensile sotto' },
      ],
    },
    {
      row: 7,
      cells: [
        { col: 1, style: 4, value: 'Versamento dipendente Fondo Pensione' },
        {
          col: 2,
          style: profile.fondoPensioneDipendente.mode === 'percent' ? 8 : 10,
          value: profile.fondoPensioneDipendente.value,
        },
        {
          col: 3,
          style: 6,
          formula:
            profile.fondoPensioneDipendente.mode === 'percent' ? 'C6*(B7/100)' : 'B7',
          value: +s.fpDipendenteEuro.toFixed(2),
        },
        {
          col: 4,
          style: 4,
          value:
            profile.fondoPensioneDipendente.mode === 'percent'
              ? 'Percentuale sulla RAL'
              : 'Importo assoluto annuo',
        },
      ],
    },
    {
      row: 8,
      cells: [
        { col: 1, style: 4, value: 'Versamento azienda Fondo Pensione' },
        {
          col: 2,
          style: profile.fondoPensioneAzienda.mode === 'percent' ? 8 : 10,
          value: profile.fondoPensioneAzienda.value,
        },
        {
          col: 3,
          style: 6,
          formula:
            profile.fondoPensioneAzienda.mode === 'percent' ? 'C6*(B8/100)' : 'B8',
          value: +s.fpAziendaEuro.toFixed(2),
        },
        {
          col: 4,
          style: 4,
          value:
            profile.fondoPensioneAzienda.mode === 'percent'
              ? 'Percentuale sulla RAL'
              : 'Importo assoluto annuo',
        },
      ],
    },
    {
      row: 9,
      cells: [
        { col: 1, style: 4, value: 'Versamento volontario Fondo Pensione' },
        { col: 2, style: 10, value: profile.fondoPensioneVolontario },
        { col: 3, style: 6, formula: 'B9', value: +s.fpVolontarioEuro.toFixed(2) },
        { col: 4, style: 4, value: 'Bonifico volontario extra' },
      ],
    },
    {
      row: 10,
      cells: [
        { col: 1, style: 5, value: 'Totale versamenti Fondo Pensione' },
        { col: 2, style: 4, value: '' },
        { col: 3, style: 7, formula: 'SUM(C7:C9)', value: +s.fpTotaleVersatoEuro.toFixed(2) },
        { col: 4, style: 4, value: 'Dipendente + Azienda + Volontario' },
      ],
    },
    {
      row: 11,
      cells: [
        { col: 1, style: 4, value: 'Riscatto laurea' },
        {
          col: 2,
          style: 4,
          value: profile.riscattoLaureaTipo === 'ordinario' ? 'Ordinario' : 'Agevolato',
        },
        { col: 3, style: 10, value: profile.riscattoLaureaImporto },
        { col: 4, style: 4, value: 'Tipologia selezionata in col. B' },
      ],
    },
    {
      row: 12,
      cells: [
        { col: 1, style: 4, value: 'Spese sanitarie' },
        { col: 2, style: 10, value: profile.speseSanitarie },
        { col: 3, style: 6, formula: 'B12', value: profile.speseSanitarie },
        { col: 4, style: 4, value: 'Soggette a franchigia prevista per legge' },
      ],
    },
    {
      row: 13,
      cells: [
        { col: 1, style: 4, value: 'Altre spese detraibili al 19%' },
        { col: 2, style: 10, value: profile.altreSpeseDetraibili19 },
        { col: 3, style: 6, formula: 'B13', value: profile.altreSpeseDetraibili19 },
        { col: 4, style: 4, value: 'Mutuo, assicurazioni, trasporto, sport, ecc.' },
      ],
    },
    {
      row: 14,
      cells: [
        { col: 1, style: 4, value: 'Detrazioni dirette in 730' },
        { col: 2, style: 10, value: profile.detrazioniDirette730 },
        { col: 3, style: 6, formula: 'B14', value: profile.detrazioniDirette730 },
        { col: 4, style: 4, value: 'Affitto, ristrutturazioni, ecobonus, ecc.' },
      ],
    },
    {
      row: 15,
      cells: [
        { col: 1, style: 4, value: 'Altri redditi imponibili IRPEF' },
        { col: 2, style: 10, value: profile.altriRedditiImponibiliIrpef },
        { col: 3, style: 6, formula: 'B15', value: profile.altriRedditiImponibiliIrpef },
        { col: 4, style: 4, value: 'Altri redditi soggetti a IRPEF' },
      ],
    },
    {
      row: 16,
      cells: [
        { col: 1, style: 4, value: 'Aliquota contributi INPS dipendente (%)' },
        { col: 2, style: 8, value: profile.aliquotaInpsDipendente },
        { col: 3, style: 6, formula: 'C6*(B16/100)', value: +s.inpsStimatoEuro.toFixed(2) },
        { col: 4, style: 4, value: 'Stima contributi previdenziali a carico dipendente' },
      ],
    },
    {
      row: 18,
      cells: [{ col: 1, style: 2, value: `DETTAGLIO RAL MESE PER MESE (${profile.anno})` }],
    },
    {
      row: 19,
      cells: [
        { col: 1, style: 3, value: 'Mese' },
        { col: 2, style: 3, value: 'RAL annualizzata attiva (€)' },
        { col: 3, style: 3, value: 'Quota mensile (RAL / 12)' },
        { col: 4, style: 3, value: 'Note' },
      ],
    },
  ];

  for (let i = 0; i < 12; i++) {
    const r = 20 + i;
    const ral = profile.ralMensili[i] ?? 0;
    rows.push({
      row: r,
      cells: [
        { col: 1, style: 4, value: FINANZE_MONTH_NAMES[i] },
        { col: 2, style: 10, value: ral },
        { col: 3, style: 6, formula: `B${r}/12`, value: +(ral / 12).toFixed(2) },
        { col: 4, style: 4, value: ral === 0 ? 'Mese non lavorato' : '' },
      ],
    });
  }

  rows.push({
    row: 32,
    cells: [
      { col: 1, style: 5, value: 'TOTALE RAL ANNUA EFFETTIVA' },
      { col: 2, style: 7, formula: 'AVERAGE(B20:B31)', value: +s.ralAnnuaEffettiva.toFixed(2) },
      { col: 3, style: 7, formula: 'SUM(C20:C31)', value: +s.ralAnnuaEffettiva.toFixed(2) },
      { col: 4, style: 4, value: `${s.mesiLavorati} mesi con RAL > 0` },
    ],
  });

  return buildWorksheetXml({
    colWidths: [40, 24, 24, 46],
    rows,
    merges: ['A1:D1', 'A18:D18'],
  });
}

function buildSheet2Calcolo(profile: FinanzeYearProfile): string {
  const calc = profile.lastCalculation;
  const rows: XlsxRow[] = [
    {
      row: 1,
      height: 28,
      cells: [{ col: 1, style: 1, value: `CALCOLO FISCALE ${profile.anno} — RIEPILOGO E FORMULE` }],
    },
  ];

  if (!calc) {
    rows.push({
      row: 3,
      cells: [
        {
          col: 1,
          style: 4,
          value: 'Nessun calcolo AI generato ancora per questo anno. Clicca "Genera calcolo" nell’app prima di esportare.',
        },
      ],
    });
    return buildWorksheetXml({ colWidths: [44, 10, 20, 48], rows, merges: ['A1:D1', 'A3:D3'] });
  }

  rows.push(
    {
      row: 3,
      cells: [
        { col: 1, style: 3, value: 'Totale principale' },
        { col: 2, style: 3, value: 'Importo (€)' },
        { col: 3, style: 3, value: 'Formula esplicita' },
        { col: 4, style: 3, value: 'Motore AI' },
      ],
    },
    {
      row: 4,
      cells: [
        { col: 1, style: 5, value: calc.redditoComplessivoBase.titolo },
        { col: 2, style: 7, value: calc.redditoComplessivoBase.totale },
        { col: 3, style: 4, value: calc.redditoComplessivoBase.formulaTestuale },
        { col: 4, style: 4, value: `${calc.provider} (${calc.model})` },
      ],
    },
    {
      row: 5,
      cells: [
        { col: 1, style: 5, value: calc.redditoComplessivoImponibile.titolo },
        { col: 2, style: 7, value: calc.redditoComplessivoImponibile.totale },
        { col: 3, style: 4, value: calc.redditoComplessivoImponibile.formulaTestuale },
        { col: 4, style: 4, value: '' },
      ],
    },
    {
      row: 6,
      cells: [
        { col: 1, style: 5, value: calc.irpefLorda.titolo },
        { col: 2, style: 7, value: calc.irpefLorda.totale },
        { col: 3, style: 4, value: calc.irpefLorda.formulaTestuale },
        { col: 4, style: 4, value: '' },
      ],
    },
    {
      row: 7,
      cells: [
        { col: 1, style: 5, value: calc.totaleDetrazioni.titolo },
        { col: 2, style: 11, value: calc.totaleDetrazioni.totale },
        { col: 3, style: 4, value: calc.totaleDetrazioni.formulaTestuale },
        { col: 4, style: 4, value: '' },
      ],
    },
    {
      row: 8,
      cells: [
        { col: 1, style: 5, value: calc.irpefNetta.titolo },
        { col: 2, style: 7, formula: 'MAX(0,B6-B7)', value: calc.irpefNetta.totale },
        { col: 3, style: 4, value: calc.irpefNetta.formulaTestuale },
        { col: 4, style: 4, value: '' },
      ],
    }
  );

  const sections: FinanzeTotalSection[] = [
    calc.redditoComplessivoBase,
    calc.redditoComplessivoImponibile,
    calc.irpefLorda,
    calc.totaleDetrazioni,
    calc.irpefNetta,
  ];

  const merges = ['A1:D1'];
  let curRow = 10;
  for (const sec of sections) {
    rows.push({
      row: curRow,
      cells: [{ col: 1, style: 2, value: `${sec.titolo.toUpperCase()} — DETTAGLIO VOCI` }],
    });
    merges.push(`A${curRow}:D${curRow}`);
    curRow += 1;

    rows.push({
      row: curRow,
      cells: [
        { col: 1, style: 3, value: 'Voce' },
        { col: 2, style: 3, value: 'Segno' },
        { col: 3, style: 3, value: 'Importo (€)' },
        { col: 4, style: 3, value: 'Dettaglio / Regola' },
      ],
    });
    curRow += 1;

    for (const v of sec.voci) {
      rows.push({
        row: curRow,
        cells: [
          { col: 1, style: 4, value: v.nome },
          { col: 2, style: 4, value: v.segno },
          { col: 3, style: 6, value: v.segno === '-' ? -Math.abs(v.valore) : v.valore },
          { col: 4, style: 4, value: v.dettaglio || '' },
        ],
      });
      curRow += 1;
    }

    rows.push({
      row: curRow,
      cells: [
        { col: 1, style: 5, value: `Totale: ${sec.titolo}` },
        { col: 2, style: 5, value: '=' },
        { col: 3, style: 7, value: sec.totale },
        { col: 4, style: 4, value: sec.formulaTestuale },
      ],
    });
    curRow += 2;
  }

  return buildWorksheetXml({ colWidths: [40, 12, 22, 54], rows, merges });
}

function buildSheet3Ottimizzazione(profile: FinanzeYearProfile): string {
  const calc = profile.lastCalculation;
  const rows: XlsxRow[] = [
    {
      row: 1,
      height: 28,
      cells: [{ col: 1, style: 1, value: `OTTIMIZZAZIONE E REGOLE FISCALI ${profile.anno}` }],
    },
  ];
  const merges = ['A1:C1'];

  if (!calc) {
    rows.push({
      row: 3,
      cells: [{ col: 1, style: 4, value: 'Genera prima un calcolo AI per visualizzare ottimizzazione e regole.' }],
    });
    return buildWorksheetXml({ colWidths: [34, 24, 58], rows, merges: ['A1:C1', 'A3:C3'] });
  }

  const opt = calc.ottimizzazione;
  rows.push(
    {
      row: 3,
      cells: [
        { col: 1, style: 3, value: 'Indicatore ottimizzazione' },
        { col: 2, style: 3, value: 'Valore' },
        { col: 3, style: 3, value: 'Note' },
      ],
    },
    {
      row: 4,
      cells: [
        { col: 1, style: 4, value: `Plafond Fondo Pensione ${profile.anno}` },
        { col: 2, style: 6, value: opt.plafondFondoPensioneAnno },
        { col: 3, style: 4, value: 'Limite massimo annuo deducibile' },
      ],
    },
    {
      row: 5,
      cells: [
        { col: 1, style: 4, value: 'Versato Fondo Pensione totale' },
        { col: 2, style: 6, value: opt.versatoFondoPensioneTotale },
        { col: 3, style: 4, value: 'Dipendente + Azienda + Volontario' },
      ],
    },
    {
      row: 6,
      cells: [
        { col: 1, style: 5, value: 'Spazio residuo deducibile FP' },
        { col: 2, style: 7, formula: 'MAX(0,B4-B5)', value: opt.deducibileResiduoFondoPensione },
        { col: 3, style: 4, value: 'Importo ancora versabile entro il 31/12' },
      ],
    },
    {
      row: 7,
      cells: [
        { col: 1, style: 4, value: 'Aliquota marginale effettiva' },
        { col: 2, style: 8, value: opt.aliquotaMarginaleEffettivaPct },
        { col: 3, style: 4, value: 'Beneficio marginale su ogni euro dedotto' },
      ],
    },
    {
      row: 8,
      cells: [
        { col: 1, style: 5, value: 'Risparmio fiscale attuale' },
        { col: 2, style: 11, value: opt.risparmioFiscaleAttuale },
        { col: 3, style: 4, value: 'Risparmio ottenuto con gli importi attuali' },
      ],
    },
    {
      row: 9,
      cells: [
        { col: 1, style: 5, value: 'Risparmio extra saturando il FP' },
        { col: 2, style: 11, value: opt.risparmioPotenzialeSaturandoFp },
        { col: 3, style: 4, value: opt.strategiaConsigliata },
      ],
    },
    {
      row: 10,
      cells: [
        { col: 1, style: 5, value: 'Confronto FP vs Riscatto Laurea' },
        { col: 2, style: 4, value: '' },
        { col: 3, style: 4, value: opt.confrontoFpVsRiscatto },
      ],
    }
  );

  let curRow = 12;
  if (calc.regoleApplicate.length > 0) {
    rows.push({
      row: curRow,
      cells: [{ col: 1, style: 2, value: `REGOLE FISCALI APPLICATE (${profile.anno})` }],
    });
    merges.push(`A${curRow}:C${curRow}`);
    curRow += 1;

    rows.push({
      row: curRow,
      cells: [
        { col: 1, style: 3, value: 'Ambito' },
        { col: 2, style: 3, value: 'Riferimento' },
        { col: 3, style: 3, value: 'Regola applicata' },
      ],
    });
    curRow += 1;

    for (const r of calc.regoleApplicate) {
      rows.push({
        row: curRow,
        cells: [
          { col: 1, style: 5, value: r.ambito },
          { col: 2, style: 4, value: r.riferimento || '' },
          { col: 3, style: 4, value: r.regola },
        ],
      });
      curRow += 1;
    }
  }

  return buildWorksheetXml({ colWidths: [34, 24, 62], rows, merges });
}

export function buildFinanzeXlsxBytes(profile: FinanzeYearProfile): Uint8Array {
  const enc = new TextEncoder();
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Dati e RAL Mensile" sheetId="1" r:id="rId1"/>
    <sheet name="Calcolo Fiscale" sheetId="2" r:id="rId2"/>
    <sheet name="Ottimizzazione e Regole" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/styles.xml', data: enc.encode(STYLES_XML) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(buildSheet1Dati(profile)) },
    { name: 'xl/worksheets/sheet2.xml', data: enc.encode(buildSheet2Calcolo(profile)) },
    { name: 'xl/worksheets/sheet3.xml', data: enc.encode(buildSheet3Ottimizzazione(profile)) },
  ]);
}

export function downloadFinanzeXlsx(profile: FinanzeYearProfile): void {
  const bytes = buildFinanzeXlsxBytes(profile);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Finanze_${profile.anno}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
