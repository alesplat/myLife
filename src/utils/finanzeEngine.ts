export type TipologiaRiscattoLaurea =
  | 'Nessuno'
  | 'Riscatto Laurea Ordinario'
  | 'Riscatto Laurea Agevolato';

export type SiNoChoice = 'Sì' | 'No';

export interface FinanzeInputs {
  /** D9: Versamento Volontario Extra al Fondo Pensione (€) */
  versamentoVolontarioFP: number;
  /** D10: Tipologia Riscatto Laurea */
  tipologiaRiscattoLaurea: TipologiaRiscattoLaurea;
  /** D11: Importo Riscatto Laurea versato nell'anno (€) */
  importoRiscattoLaurea: number;
  /** D12: Altri Redditi Imponibili IRPEF (€) */
  altriRedditiImponibili: number;
  /** D13: Ritenute IRPEF già subite su Altri Redditi (€) */
  ritenuteIrpefAltriRedditi: number;
  /** D14: Addizionale Regionale già subita su Altri Redditi (€) */
  addizionaleRegionaleAltriRedditi: number;
  /** D15: Addizionale Comunale già subita su Altri Redditi (€) */
  addizionaleComunaleAltriRedditi: number;
  /** D16: Spese Sanitarie Totali nell'anno (€) */
  speseSanitarieTotali: number;
  /** D17: Altre Spese Detraibili al 19% (€) */
  altreSpeseDetraibili19: number;
  /** D18: Detrazioni Dirette in 730 (€) */
  detrazioniDirette730: number;
  /** D19: Limite ordinario annuo deducibile FP (dal 2026) (€) */
  limiteOrdinarioFP: number;
  /** D20: Extra-deducibilità giovani (1ª occupazione post 2007)? */
  extraDeducibilitaGiovani: SiNoChoice;
  /** D21: Extra-plafond FP utilizzabile quest'anno (max 2.650 €) */
  extraPlafondFP: number;
  /** D22: Aliquota Contributi INPS Dipendente (decimal, e.g. 0.0919 = 9.19%) */
  aliquotaInpsDipendente: number;
}

export interface FinanzeCedolinoRow {
  mese: string;
  ralInVigore: number; // B
  totaleCompetenze: number; // C
  contribPrevDip: number; // D
  imponibilePrev4IAE: number; // E
  fpDipCraipi: number; // F
  fpAziendaCraipi: number; // G
  imponibileIrpefMese: number; // H
  irpefLordaMese: number; // I
  detrazioniMese: number; // J
  irpefNettaMese: number; // K
  irpefDistinta14a: number; // L
  addRegAP: number; // M
  addComAP: number; // N
  addComAccto: number; // O
  nettoPagatoBusta: number; // P
  noteCedolino: string; // Q
}

export interface FinanzeConguaglio {
  imponibileIrpef: number; // H17
  irpefLorda: number; // I17
  detrazioni: number; // J17
  addRegionale: number; // M17
  addComunale: number; // N17
  note: string; // Q17
}

export interface FinanzeWorkbookData {
  updatedAt: string;
  inputs: FinanzeInputs;
  cedolini: FinanzeCedolinoRow[];
  conguaglio: FinanzeConguaglio;
}

export interface FinanzeCedoliniTotals {
  ralMedia: number; // B16 = AVERAGE(B4:B15)
  totaleCompetenze: number; // C16
  contribPrevDip: number; // D16
  imponibilePrev4IAE: number; // E16
  fpDipCraipi: number; // F16
  fpAziendaCraipi: number; // G16
  imponibileIrpefMese: number; // H16
  irpefLordaMese: number; // I16
  detrazioniMese: number; // J16
  irpefNettaMese: number; // K16
  irpefDistinta14a: number; // L16
  addRegAP: number; // M16
  addComAP: number; // N16
  addComAccto: number; // O16
  nettoPagatoBusta: number; // P16
  conguaglioIrpefNetta: number; // K17 = I17 - J17
}

export interface FinanzeFondoPensioneCalc {
  limiteOrdinario: number; // B5 = D19
  extraGiovani: SiNoChoice; // B6 = D20
  extraPlafondInput: number; // B7 = D21
  plafondMassimoTotale: number; // B8
  quotaDipendente: number; // B10 = F16
  quotaAzienda: number; // B11 = G16
  totaleVersatoBusta: number; // B12 = B10 + B11
  bonificoMaxResiduo: number; // B13 = MAX(0, B8 - B12)
  versamentoVolontario: number; // B14 = D9
  deduzioneEffettivaFP: number; // B15 = MIN(B14, B13)
  eccedenzaNonDeducibile: number; // B16 = MAX(0, B12 + B14 - B8)
}

export interface FinanzeScaglioneRow {
  label: string;
  da: number;
  finoA: number;
  aliquota: number;
  imponibile: number;
  irpefLorda: number;
  note: string;
}

export interface FinanzeConguaglioRow {
  label: string;
  dovutoAnnuo: number;
  giaTrattenuto: number;
  saldo730: number;
  esito: 'A CREDITO' | 'A DEBITO';
  note: string;
}

export interface FinanzeComputed {
  cedoliniTotals: FinanzeCedoliniTotals;
  fondoPensione: FinanzeFondoPensioneCalc;
  // Section 3: Ricostruzione Imponibile & Scaglioni
  imponibileCedolini: number; // D32 = H17
  altriRedditi: number; // D33 = D12
  redditoComplessivo: number; // D34 = D32 + D33
  deduzioneFPVolontario: number; // D35 = B15
  deduzioneRiscattoLaurea: number; // D36 = IF(D10="Nessuno", 0, D11)
  redditoImponibileNetto: number; // D37 = MAX(0, D34 - D35 - D36)
  scaglioni: FinanzeScaglioneRow[];
  aliquotaMarginale: number; // E43
  totaleImponibileScaglioni: number; // F43
  totaleIrpefLorda: number; // G43
  // Section 2: Ottimizzazione Deducibilità
  quotaInScaglione33: number; // D24 = MAX(0, D34 - 28000)
  quotaDeducibileTotale: number; // D25 = D35 + D36
  risparmioIrpef: number; // D26
  aliquotaAddizionaliEffettiva: number; // (M17 + N17) / H16
  risparmioAddizionali: number; // D27
  risparmioFiscaleTotale: number; // D28 = D26 + D27
  recuperoPercentuale: number; // D29 = IF(D25 > 0, D28 / D25, 0)
  // Section 4: Calcolo Conguaglio 730
  detrazioneLavoroDipendente: number;
  ulterioreDetrazione25_35k: number;
  taglioCuneo20_40k: number;
  detrazioniSpese730: number;
  righeConguaglio: FinanzeConguaglioRow[];
  totaleDovutoAnnuo: number; // C50
  totaleGiaTrattenuto: number; // D50
  totaleSaldo730: number; // E50
  esitoFinale730: 'RIMBORSO' | 'DA PAGARE'; // F50
}

export function createDefaultFinanzeData(): FinanzeWorkbookData {
  return {
    updatedAt: '',
    inputs: {
      versamentoVolontarioFP: 0,
      tipologiaRiscattoLaurea: 'Riscatto Laurea Agevolato',
      importoRiscattoLaurea: 1275,
      altriRedditiImponibili: 4147.47,
      ritenuteIrpefAltriRedditi: 953.92,
      addizionaleRegionaleAltriRedditi: 51.01,
      addizionaleComunaleAltriRedditi: 0,
      speseSanitarieTotali: 2500,
      altreSpeseDetraibili19: 250,
      detrazioniDirette730: 0,
      limiteOrdinarioFP: 5300,
      extraDeducibilitaGiovani: 'No',
      extraPlafondFP: 0,
      aliquotaInpsDipendente: 0.0919,
    },
    cedolini: [
      {
        mese: 'Gennaio',
        ralInVigore: 31760.37,
        totaleCompetenze: 2761.87,
        contribPrevDip: 211.05,
        imponibilePrev4IAE: 2231,
        fpDipCraipi: 22.31,
        fpAziendaCraipi: 44.62,
        imponibileIrpefMese: 1997.64,
        irpefLordaMese: 459.46,
        detrazioniMese: 167.89,
        irpefNettaMese: 291.57,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.53,
        addComAccto: 0,
        nettoPagatoBusta: 1740.49,
        noteCedolino: 'Include credito welfare 445 €',
      },
      {
        mese: 'Febbraio',
        ralInVigore: 31760.37,
        totaleCompetenze: 2558.18,
        contribPrevDip: 210.3,
        imponibilePrev4IAE: 2223,
        fpDipCraipi: 22.31,
        fpAziendaCraipi: 44.63,
        imponibileIrpefMese: 1990.42,
        irpefLordaMese: 457.8,
        detrazioniMese: 152.53,
        irpefNettaMese: 305.27,
        irpefDistinta14a: 0,
        addRegAP: 31.14,
        addComAP: 18.52,
        addComAccto: 0,
        nettoPagatoBusta: 1960.44,
        noteCedolino: 'Include rimborso welfare 250 €',
      },
      {
        mese: 'Marzo',
        ralInVigore: 31760.37,
        totaleCompetenze: 2353.14,
        contribPrevDip: 214.55,
        imponibilePrev4IAE: 2268,
        fpDipCraipi: 22.31,
        fpAziendaCraipi: 44.63,
        imponibileIrpefMese: 2031.35,
        irpefLordaMese: 467.21,
        detrazioniMese: 166.96,
        irpefNettaMese: 300.25,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.53,
        addComAccto: 7.43,
        nettoPagatoBusta: 1757.2,
        noteCedolino: 'Straordinari 36,75 €',
      },
      {
        mese: 'Aprile',
        ralInVigore: 31760.37,
        totaleCompetenze: 3020.67,
        contribPrevDip: 272.45,
        imponibilePrev4IAE: 2880,
        fpDipCraipi: 28.8,
        fpAziendaCraipi: 57.59,
        imponibileIrpefMese: 2578.31,
        irpefLordaMese: 617.51,
        detrazioniMese: 147.48,
        irpefNettaMese: 470.03,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.52,
        addComAccto: 7.43,
        nettoPagatoBusta: 2129.66,
        noteCedolino: 'Premi produzione AP/AC',
      },
      {
        mese: 'Maggio',
        ralInVigore: 31760.37,
        totaleCompetenze: 2316.39,
        contribPrevDip: 211.05,
        imponibilePrev4IAE: 2231,
        fpDipCraipi: 22.31,
        fpAziendaCraipi: 44.63,
        imponibileIrpefMese: 1998.01,
        irpefLordaMese: 459.54,
        detrazioniMese: 155.33,
        irpefNettaMese: 304.21,
        irpefDistinta14a: 0,
        addRegAP: 31.14,
        addComAP: 18.53,
        addComAccto: 7.42,
        nettoPagatoBusta: 1718.75,
        noteCedolino: 'Mese ordinario',
      },
      {
        mese: 'Giugno',
        ralInVigore: 32320.37,
        totaleCompetenze: 4614.87,
        contribPrevDip: 428.83,
        imponibilePrev4IAE: 4533,
        fpDipCraipi: 45.33,
        fpAziendaCraipi: 90.65,
        imponibileIrpefMese: 1797.39,
        irpefLordaMese: 413.4,
        detrazioniMese: 153.07,
        irpefNettaMese: 260.33,
        irpefDistinta14a: 520.06,
        addRegAP: 31.15,
        addComAP: 18.52,
        addComAccto: 7.43,
        nettoPagatoBusta: 3301.04,
        noteCedolino: '14ª mens. (2.261,13 € imp., IRPEF 520,06 €)',
      },
      {
        mese: 'Luglio',
        ralInVigore: 32320.37,
        totaleCompetenze: 3395.39,
        contribPrevDip: 214.83,
        imponibilePrev4IAE: 2271,
        fpDipCraipi: 22.71,
        fpAziendaCraipi: 45.43,
        imponibileIrpefMese: 2033.92,
        irpefLordaMese: 467.8,
        detrazioniMese: 158.75,
        irpefNettaMese: 309.05,
        irpefDistinta14a: 0,
        addRegAP: 31.14,
        addComAP: 18.53,
        addComAccto: 7.43,
        nettoPagatoBusta: 2737.69,
        noteCedolino: 'Rimborso 730 prec. (+989 €)',
      },
      {
        mese: 'Agosto',
        ralInVigore: 32320.37,
        totaleCompetenze: 2371.39,
        contribPrevDip: 214.84,
        imponibilePrev4IAE: 2271,
        fpDipCraipi: 22.71,
        fpAziendaCraipi: 45.43,
        imponibileIrpefMese: 2033.91,
        irpefLordaMese: 467.8,
        detrazioniMese: 159.35,
        irpefNettaMese: 308.45,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.52,
        addComAccto: 7.43,
        nettoPagatoBusta: 1751.71,
        noteCedolino: 'Fringe welfare 15 €',
      },
      {
        mese: 'Settembre',
        ralInVigore: 32320.37,
        totaleCompetenze: 2603.65,
        contribPrevDip: 214.83,
        imponibilePrev4IAE: 2271,
        fpDipCraipi: 22.71,
        fpAziendaCraipi: 45.43,
        imponibileIrpefMese: 2033.92,
        irpefLordaMese: 467.8,
        detrazioniMese: 154.84,
        irpefNettaMese: 312.96,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.53,
        addComAccto: 7.42,
        nettoPagatoBusta: 1746.05,
        noteCedolino: 'Fringe welfare 250 €',
      },
      {
        mese: 'Ottobre',
        ralInVigore: 33406.91,
        totaleCompetenze: 4190.79,
        contribPrevDip: 383.7,
        imponibilePrev4IAE: 4056,
        fpDipCraipi: 40.56,
        fpAziendaCraipi: 46.98,
        imponibileIrpefMese: 2103.25,
        irpefLordaMese: 483.75,
        detrazioniMese: 159.56,
        irpefNettaMese: 324.19,
        irpefDistinta14a: 0,
        addRegAP: 31.14,
        addComAP: 18.52,
        addComAccto: 7.43,
        nettoPagatoBusta: 3335.46,
        noteCedolino: 'Scatto anzianità + Premio Risultato 1.706,79 €',
      },
      {
        mese: 'Novembre',
        ralInVigore: 33406.91,
        totaleCompetenze: 2546.7,
        contribPrevDip: 230.73,
        imponibilePrev4IAE: 2439,
        fpDipCraipi: 23.49,
        fpAziendaCraipi: 46.98,
        imponibileIrpefMese: 2185.29,
        irpefLordaMese: 502.62,
        detrazioniMese: 153.71,
        irpefNettaMese: 348.91,
        irpefDistinta14a: 0,
        addRegAP: 31.15,
        addComAP: 18.53,
        addComAccto: 7.43,
        nettoPagatoBusta: 1860.03,
        noteCedolino: 'Fest. cad. domenica 90,35 €',
      },
      {
        mese: 'Dicembre',
        ralInVigore: 33406.91,
        totaleCompetenze: 5226.14,
        contribPrevDip: 466.94,
        imponibilePrev4IAE: 4912,
        fpDipCraipi: 46.98,
        fpAziendaCraipi: 93.96,
        imponibileIrpefMese: 4399.92,
        irpefLordaMese: 1242,
        detrazioniMese: 140.27,
        irpefNettaMese: 1009.9,
        irpefDistinta14a: 0,
        addRegAP: 110.08,
        addComAP: 91.83,
        addComAccto: 0,
        nettoPagatoBusta: 2585.89,
        noteCedolino: '13ª mens. + Conguaglio (IRPEF netta mese: 1.101,73 - 91,83)',
      },
    ],
    conguaglio: {
      imponibileIrpef: 29444.46,
      irpefLorda: 6916.67,
      detrazioni: 1849.51,
      addRegionale: 362.17,
      addComunale: 168.71,
      note: 'Imp. 29.444,46 € | Lorda 6.916,67 € (7.026,75-110,08) | Detr. 1.849,51 € (1.869,74-20,23)',
    },
  };
}

function safeNum(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeFinanzeData(raw: unknown): FinanzeWorkbookData {
  const def = createDefaultFinanzeData();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Partial<FinanzeWorkbookData>;
  const ri = (obj.inputs && typeof obj.inputs === 'object' ? obj.inputs : {}) as Partial<FinanzeInputs>;
  const validTipologie: TipologiaRiscattoLaurea[] = [
    'Nessuno',
    'Riscatto Laurea Ordinario',
    'Riscatto Laurea Agevolato',
  ];

  const inputs: FinanzeInputs = {
    versamentoVolontarioFP: Math.max(0, safeNum(ri.versamentoVolontarioFP, def.inputs.versamentoVolontarioFP)),
    tipologiaRiscattoLaurea: validTipologie.includes(ri.tipologiaRiscattoLaurea as TipologiaRiscattoLaurea)
      ? (ri.tipologiaRiscattoLaurea as TipologiaRiscattoLaurea)
      : def.inputs.tipologiaRiscattoLaurea,
    importoRiscattoLaurea: Math.max(0, safeNum(ri.importoRiscattoLaurea, def.inputs.importoRiscattoLaurea)),
    altriRedditiImponibili: Math.max(0, safeNum(ri.altriRedditiImponibili, def.inputs.altriRedditiImponibili)),
    ritenuteIrpefAltriRedditi: Math.max(0, safeNum(ri.ritenuteIrpefAltriRedditi, def.inputs.ritenuteIrpefAltriRedditi)),
    addizionaleRegionaleAltriRedditi: Math.max(
      0,
      safeNum(ri.addizionaleRegionaleAltriRedditi, def.inputs.addizionaleRegionaleAltriRedditi)
    ),
    addizionaleComunaleAltriRedditi: Math.max(
      0,
      safeNum(ri.addizionaleComunaleAltriRedditi, def.inputs.addizionaleComunaleAltriRedditi)
    ),
    speseSanitarieTotali: Math.max(0, safeNum(ri.speseSanitarieTotali, def.inputs.speseSanitarieTotali)),
    altreSpeseDetraibili19: Math.max(0, safeNum(ri.altreSpeseDetraibili19, def.inputs.altreSpeseDetraibili19)),
    detrazioniDirette730: Math.max(0, safeNum(ri.detrazioniDirette730, def.inputs.detrazioniDirette730)),
    limiteOrdinarioFP: Math.max(0, safeNum(ri.limiteOrdinarioFP, def.inputs.limiteOrdinarioFP)),
    extraDeducibilitaGiovani:
      ri.extraDeducibilitaGiovani === 'Sì' || ri.extraDeducibilitaGiovani === 'No'
        ? ri.extraDeducibilitaGiovani
        : def.inputs.extraDeducibilitaGiovani,
    extraPlafondFP: Math.max(0, safeNum(ri.extraPlafondFP, def.inputs.extraPlafondFP)),
    aliquotaInpsDipendente: Math.max(0, Math.min(1, safeNum(ri.aliquotaInpsDipendente, def.inputs.aliquotaInpsDipendente))),
  };

  const cedolini: FinanzeCedolinoRow[] = def.cedolini.map((defRow, i) => {
    const src = Array.isArray(obj.cedolini) && obj.cedolini[i] && typeof obj.cedolini[i] === 'object'
      ? (obj.cedolini[i] as Partial<FinanzeCedolinoRow>)
      : {};
    return {
      mese: typeof src.mese === 'string' && src.mese.trim() ? src.mese : defRow.mese,
      ralInVigore: safeNum(src.ralInVigore, defRow.ralInVigore),
      totaleCompetenze: safeNum(src.totaleCompetenze, defRow.totaleCompetenze),
      contribPrevDip: safeNum(src.contribPrevDip, defRow.contribPrevDip),
      imponibilePrev4IAE: safeNum(src.imponibilePrev4IAE, defRow.imponibilePrev4IAE),
      fpDipCraipi: safeNum(src.fpDipCraipi, defRow.fpDipCraipi),
      fpAziendaCraipi: safeNum(src.fpAziendaCraipi, defRow.fpAziendaCraipi),
      imponibileIrpefMese: safeNum(src.imponibileIrpefMese, defRow.imponibileIrpefMese),
      irpefLordaMese: safeNum(src.irpefLordaMese, defRow.irpefLordaMese),
      detrazioniMese: safeNum(src.detrazioniMese, defRow.detrazioniMese),
      irpefNettaMese: safeNum(src.irpefNettaMese, defRow.irpefNettaMese),
      irpefDistinta14a: safeNum(src.irpefDistinta14a, defRow.irpefDistinta14a),
      addRegAP: safeNum(src.addRegAP, defRow.addRegAP),
      addComAP: safeNum(src.addComAP, defRow.addComAP),
      addComAccto: safeNum(src.addComAccto, defRow.addComAccto),
      nettoPagatoBusta: safeNum(src.nettoPagatoBusta, defRow.nettoPagatoBusta),
      noteCedolino: typeof src.noteCedolino === 'string' ? src.noteCedolino : defRow.noteCedolino,
    };
  });

  const rc = (obj.conguaglio && typeof obj.conguaglio === 'object' ? obj.conguaglio : {}) as Partial<FinanzeConguaglio>;
  const conguaglio: FinanzeConguaglio = {
    imponibileIrpef: safeNum(rc.imponibileIrpef, def.conguaglio.imponibileIrpef),
    irpefLorda: safeNum(rc.irpefLorda, def.conguaglio.irpefLorda),
    detrazioni: safeNum(rc.detrazioni, def.conguaglio.detrazioni),
    addRegionale: safeNum(rc.addRegionale, def.conguaglio.addRegionale),
    addComunale: safeNum(rc.addComunale, def.conguaglio.addComunale),
    note: typeof rc.note === 'string' ? rc.note : def.conguaglio.note,
  };

  return {
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    inputs,
    cedolini,
    conguaglio,
  };
}

function calcIrpefLorda2026(imponibile: number): number {
  const base = Math.max(0, imponibile);
  const s1 = Math.min(base, 28000) * 0.23;
  const s2 = Math.max(0, Math.min(base, 50000) - 28000) * 0.33;
  const s3 = Math.max(0, base - 50000) * 0.43;
  return s1 + s2 + s3;
}

/**
 * Replicates 100% of the formulas across 'Riepilogo e 730', 'Dettaglio Cedolini',
 * and 'Fondo Pensione' from Analisi_Cedolini_RAI_2026_730_e_CRAIPI-v7.xlsx.
 */
export function computeFinanze(data: FinanzeWorkbookData): FinanzeComputed {
  const { inputs, cedolini, conguaglio } = data;
  const sum = (fn: (r: FinanzeCedolinoRow) => number) => cedolini.reduce((acc, r) => acc + fn(r), 0);

  const cedoliniTotals: FinanzeCedoliniTotals = {
    ralMedia: cedolini.length > 0 ? sum((r) => r.ralInVigore) / cedolini.length : 0,
    totaleCompetenze: sum((r) => r.totaleCompetenze),
    contribPrevDip: sum((r) => r.contribPrevDip),
    imponibilePrev4IAE: sum((r) => r.imponibilePrev4IAE),
    fpDipCraipi: sum((r) => r.fpDipCraipi),
    fpAziendaCraipi: sum((r) => r.fpAziendaCraipi),
    imponibileIrpefMese: sum((r) => r.imponibileIrpefMese),
    irpefLordaMese: sum((r) => r.irpefLordaMese),
    detrazioniMese: sum((r) => r.detrazioniMese),
    irpefNettaMese: sum((r) => r.irpefNettaMese),
    irpefDistinta14a: sum((r) => r.irpefDistinta14a),
    addRegAP: sum((r) => r.addRegAP),
    addComAP: sum((r) => r.addComAP),
    addComAccto: sum((r) => r.addComAccto),
    nettoPagatoBusta: sum((r) => r.nettoPagatoBusta),
    conguaglioIrpefNetta: conguaglio.irpefLorda - conguaglio.detrazioni,
  };

  // Sheet 3: Fondo Pensione
  const limiteOrdinario = inputs.limiteOrdinarioFP;
  const extraGiovani = inputs.extraDeducibilitaGiovani;
  const extraPlafondInput = inputs.extraPlafondFP;
  const plafondMassimoTotale =
    extraGiovani === 'Sì' ? limiteOrdinario + Math.min(2650, extraPlafondInput) : limiteOrdinario;
  const quotaDipendente = cedoliniTotals.fpDipCraipi;
  const quotaAzienda = cedoliniTotals.fpAziendaCraipi;
  const totaleVersatoBusta = quotaDipendente + quotaAzienda;
  const bonificoMaxResiduo = Math.max(0, plafondMassimoTotale - totaleVersatoBusta);
  const versamentoVolontario = inputs.versamentoVolontarioFP;
  const deduzioneEffettivaFP = Math.min(versamentoVolontario, bonificoMaxResiduo);
  const eccedenzaNonDeducibile = Math.max(0, totaleVersatoBusta + versamentoVolontario - plafondMassimoTotale);

  const fondoPensione: FinanzeFondoPensioneCalc = {
    limiteOrdinario,
    extraGiovani,
    extraPlafondInput,
    plafondMassimoTotale,
    quotaDipendente,
    quotaAzienda,
    totaleVersatoBusta,
    bonificoMaxResiduo,
    versamentoVolontario,
    deduzioneEffettivaFP,
    eccedenzaNonDeducibile,
  };

  // Sheet 1 — Section 3: Ricostruzione Imponibile & Scaglioni 2026
  const imponibileCedolini = conguaglio.imponibileIrpef; // D32 = 'Dettaglio Cedolini'!H17
  const altriRedditi = inputs.altriRedditiImponibili; // D33 = D12
  const redditoComplessivo = imponibileCedolini + altriRedditi; // D34
  const deduzioneFPVolontario = fondoPensione.deduzioneEffettivaFP; // D35 = 'Fondo Pensione'!B15
  const deduzioneRiscattoLaurea =
    inputs.tipologiaRiscattoLaurea === 'Nessuno' ? 0 : inputs.importoRiscattoLaurea; // D36
  const redditoImponibileNetto = Math.max(0, redditoComplessivo - deduzioneFPVolontario - deduzioneRiscattoLaurea); // D37

  const s1Imp = Math.max(0, Math.min(redditoImponibileNetto, 28000) - 0);
  const s2Imp = Math.max(0, Math.min(redditoImponibileNetto, 50000) - 28000);
  const s3Imp = Math.max(0, Math.min(redditoImponibileNetto, 999999999) - 50000);

  const scaglioni: FinanzeScaglioneRow[] = [
    {
      label: '1° Scaglione (0 – 28.000 €)',
      da: 0,
      finoA: 28000,
      aliquota: 0.23,
      imponibile: s1Imp,
      irpefLorda: s1Imp * 0.23,
      note: 'Aliquota base 2026',
    },
    {
      label: '2° Scaglione (28.001 – 50.000 €)',
      da: 28000,
      finoA: 50000,
      aliquota: 0.33,
      imponibile: s2Imp,
      irpefLorda: s2Imp * 0.33,
      note: 'Ridotta al 33% nel 2026',
    },
    {
      label: '3° Scaglione (Oltre 50.000 €)',
      da: 50000,
      finoA: 999999999,
      aliquota: 0.43,
      imponibile: s3Imp,
      irpefLorda: s3Imp * 0.43,
      note: 'Aliquota massima',
    },
  ];

  const aliquotaMarginale =
    redditoImponibileNetto > 50000 ? 0.43 : redditoImponibileNetto > 28000 ? 0.33 : 0.23; // E43
  const totaleImponibileScaglioni = scaglioni.reduce((a, r) => a + r.imponibile, 0); // F43
  const totaleIrpefLorda = scaglioni.reduce((a, r) => a + r.irpefLorda, 0); // G43

  // Effective addizionali rates (with exact Excel parity: M17=362.17, N17=168.71, H16=27183.33 => 530.88/27183.33)
  const baseImponibileAddizionali = cedoliniTotals.imponibileIrpefMese > 0 ? cedoliniTotals.imponibileIrpefMese : 27183.33;
  const coeffReg = conguaglio.addRegionale / baseImponibileAddizionali;
  const coeffCom = conguaglio.addComunale / baseImponibileAddizionali;
  const aliquotaAddizionaliEffettiva = (conguaglio.addRegionale + conguaglio.addComunale) / baseImponibileAddizionali;

  // Sheet 1 — Section 2: Ottimizzazione Deducibilità
  const quotaInScaglione33 = Math.max(0, redditoComplessivo - 28000); // D24
  const quotaDeducibileTotale = deduzioneFPVolontario + deduzioneRiscattoLaurea; // D25
  const risparmioIrpef = calcIrpefLorda2026(redditoComplessivo) - calcIrpefLorda2026(redditoImponibileNetto); // D26
  const risparmioAddizionali = quotaDeducibileTotale * aliquotaAddizionaliEffettiva; // D27
  const risparmioFiscaleTotale = risparmioIrpef + risparmioAddizionali; // D28
  const recuperoPercentuale = quotaDeducibileTotale > 0 ? risparmioFiscaleTotale / quotaDeducibileTotale : 0; // D29

  // Sheet 1 — Section 4: Calcolo Conguaglio 730
  const detrazioneLavoroDipendente =
    redditoComplessivo <= 15000
      ? 1955
      : redditoComplessivo <= 28000
        ? 1910 + (1190 * (28000 - redditoComplessivo)) / 13000
        : redditoComplessivo <= 50000
          ? (1910 * (50000 - redditoComplessivo)) / 22000
          : 0;

  const ulterioreDetrazione25_35k =
    redditoComplessivo > 25000 && redditoComplessivo <= 35000 ? 65 : 0;

  const taglioCuneo20_40k =
    redditoComplessivo > 20000 && redditoComplessivo <= 32000
      ? 1000
      : redditoComplessivo > 32000 && redditoComplessivo <= 40000
        ? (1000 * (40000 - redditoComplessivo)) / 8000
        : 0;

  const detrazioniSpese730 =
    Math.max(0, inputs.speseSanitarieTotali - 129.11) * 0.19 +
    inputs.altreSpeseDetraibili19 * 0.19 +
    inputs.detrazioniDirette730;

  const irpefNettaDovuta = Math.max(
    0,
    totaleIrpefLorda -
      (detrazioneLavoroDipendente + ulterioreDetrazione25_35k + taglioCuneo20_40k) -
      detrazioniSpese730
  ); // C47
  const irpefNettaTrattenuta = cedoliniTotals.conguaglioIrpefNetta + inputs.ritenuteIrpefAltriRedditi; // D47
  const saldoIrpef = irpefNettaTrattenuta - irpefNettaDovuta; // E47

  const addRegDovuta = irpefNettaDovuta > 0 ? redditoImponibileNetto * coeffReg : 0; // C48
  const addRegTrattenuta = conguaglio.addRegionale + inputs.addizionaleRegionaleAltriRedditi; // D48
  const saldoAddReg = addRegTrattenuta - addRegDovuta; // E48

  const addComDovuta = irpefNettaDovuta > 0 ? redditoImponibileNetto * coeffCom : 0; // C49
  const addComTrattenuta = conguaglio.addComunale + inputs.addizionaleComunaleAltriRedditi; // D49
  const saldoAddCom = addComTrattenuta - addComDovuta; // E49

  const righeConguaglio: FinanzeConguaglioRow[] = [
    {
      label: 'IRPEF Netta (2026)',
      dovutoAnnuo: irpefNettaDovuta,
      giaTrattenuto: irpefNettaTrattenuta,
      saldo730: saldoIrpef,
      esito: saldoIrpef >= 0 ? 'A CREDITO' : 'A DEBITO',
      note: `Conguaglio dic. (${formatEuro(cedoliniTotals.conguaglioIrpefNetta)}) + rit. IRPEF altri redditi (D13)`,
    },
    {
      label: `Addizionale Regionale (eff. ~${(coeffReg * 100).toFixed(2).replace('.', ',')}%)`,
      dovutoAnnuo: addRegDovuta,
      giaTrattenuto: addRegTrattenuta,
      saldo730: saldoAddReg,
      esito: saldoAddReg >= 0 ? 'A CREDITO' : 'A DEBITO',
      note: `Conguaglio dic. (${formatEuro(conguaglio.addRegionale)}) + Add. Reg. altri redditi (D14)`,
    },
    {
      label: `Addizionale Comunale (eff. ~${(coeffCom * 100).toFixed(2).replace('.', ',')}%)`,
      dovutoAnnuo: addComDovuta,
      giaTrattenuto: addComTrattenuta,
      saldo730: saldoAddCom,
      esito: saldoAddCom >= 0 ? 'A CREDITO' : 'A DEBITO',
      note: `Conguaglio dic. (${formatEuro(conguaglio.addComunale)}) + Add. Com. altri redditi (D15)`,
    },
  ];

  const totaleDovutoAnnuo = irpefNettaDovuta + addRegDovuta + addComDovuta; // C50
  const totaleGiaTrattenuto = irpefNettaTrattenuta + addRegTrattenuta + addComTrattenuta; // D50
  const totaleSaldo730 = saldoIrpef + saldoAddReg + saldoAddCom; // E50
  const esitoFinale730: 'RIMBORSO' | 'DA PAGARE' = totaleSaldo730 >= 0 ? 'RIMBORSO' : 'DA PAGARE';

  return {
    cedoliniTotals,
    fondoPensione,
    imponibileCedolini,
    altriRedditi,
    redditoComplessivo,
    deduzioneFPVolontario,
    deduzioneRiscattoLaurea,
    redditoImponibileNetto,
    scaglioni,
    aliquotaMarginale,
    totaleImponibileScaglioni,
    totaleIrpefLorda,
    quotaInScaglione33,
    quotaDeducibileTotale,
    risparmioIrpef,
    aliquotaAddizionaliEffettiva,
    risparmioAddizionali,
    risparmioFiscaleTotale,
    recuperoPercentuale,
    detrazioneLavoroDipendente,
    ulterioreDetrazione25_35k,
    taglioCuneo20_40k,
    detrazioniSpese730,
    righeConguaglio,
    totaleDovutoAnnuo,
    totaleGiaTrattenuto,
    totaleSaldo730,
    esitoFinale730,
  };
}

export function formatEuro(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

export function formatSignedEuro(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe > 0 ? '+' : '';
  return `${sign}${formatEuro(safe)}`;
}

export function formatPercent(decimalValue: number): string {
  const safe = Number.isFinite(decimalValue) ? decimalValue : 0;
  return `${(safe * 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}
