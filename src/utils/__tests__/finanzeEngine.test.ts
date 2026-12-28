import { describe, expect, it } from 'vitest';
import {
  computeFinanze,
  createDefaultFinanzeData,
  normalizeFinanzeData,
} from '../finanzeEngine';
import { buildFinanzeXlsxBytes } from '../finanzeXlsxExport';

describe('Finanze calculation engine (1:1 parity with Analisi_Cedolini_RAI_2026_730_e_CRAIPI-v7.xlsx)', () => {
  it('matches every cached value in the original Excel workbook', () => {
    const data = createDefaultFinanzeData();
    const res = computeFinanze(data);

    // Dettaglio Cedolini row 16 & 17
    expect(res.cedoliniTotals.ralMedia).toBeCloseTo(32358.671667, 4);
    expect(res.cedoliniTotals.totaleCompetenze).toBeCloseTo(37959.18, 2);
    expect(res.cedoliniTotals.contribPrevDip).toBeCloseTo(3274.1, 2);
    expect(res.cedoliniTotals.imponibilePrev4IAE).toBeCloseTo(34586, 2);
    expect(res.cedoliniTotals.fpDipCraipi).toBeCloseTo(342.53, 2);
    expect(res.cedoliniTotals.fpAziendaCraipi).toBeCloseTo(650.96, 2);
    expect(res.cedoliniTotals.imponibileIrpefMese).toBeCloseTo(27183.33, 2);
    expect(res.cedoliniTotals.irpefLordaMese).toBeCloseTo(6506.69, 2);
    expect(res.cedoliniTotals.detrazioniMese).toBeCloseTo(1869.74, 2);
    expect(res.cedoliniTotals.irpefNettaMese).toBeCloseTo(4545.12, 2);
    expect(res.cedoliniTotals.irpefDistinta14a).toBeCloseTo(520.06, 2);
    expect(res.cedoliniTotals.addRegAP).toBeCloseTo(452.69, 2);
    expect(res.cedoliniTotals.addComAP).toBeCloseTo(295.61, 2);
    expect(res.cedoliniTotals.addComAccto).toBeCloseTo(66.85, 2);
    expect(res.cedoliniTotals.nettoPagatoBusta).toBeCloseTo(26624.41, 2);
    expect(res.cedoliniTotals.conguaglioIrpefNetta).toBeCloseTo(5067.16, 2);

    // Fondo Pensione sheet
    expect(res.fondoPensione.plafondMassimoTotale).toBeCloseTo(5300, 2);
    expect(res.fondoPensione.totaleVersatoBusta).toBeCloseTo(993.49, 2);
    expect(res.fondoPensione.bonificoMaxResiduo).toBeCloseTo(4306.51, 2);
    expect(res.fondoPensione.deduzioneEffettivaFP).toBe(0);
    expect(res.fondoPensione.eccedenzaNonDeducibile).toBe(0);

    // Riepilogo e 730 KPI & sections
    expect(res.redditoComplessivo).toBeCloseTo(33591.93, 2);
    expect(res.redditoImponibileNetto).toBeCloseTo(32316.93, 2);
    expect(res.quotaInScaglione33).toBeCloseTo(5591.93, 2);
    expect(res.quotaDeducibileTotale).toBeCloseTo(1275, 2);
    expect(res.risparmioIrpef).toBeCloseTo(420.75, 2);
    expect(res.risparmioAddizionali).toBeCloseTo(24.90026, 4);
    expect(res.risparmioFiscaleTotale).toBeCloseTo(445.65026, 4);
    expect(res.recuperoPercentuale).toBeCloseTo(0.3495296, 5);

    // Scaglioni IRPEF 2026
    expect(res.scaglioni[0].irpefLorda).toBeCloseTo(6440, 2);
    expect(res.scaglioni[1].imponibile).toBeCloseTo(4316.93, 2);
    expect(res.scaglioni[1].irpefLorda).toBeCloseTo(1424.5869, 4);
    expect(res.scaglioni[2].irpefLorda).toBe(0);
    expect(res.aliquotaMarginale).toBe(0.33);
    expect(res.totaleIrpefLorda).toBeCloseTo(7864.5869, 4);

    // Conguaglio 730
    expect(res.righeConguaglio[0].dovutoAnnuo).toBeCloseTo(5076.090245, 4);
    expect(res.righeConguaglio[0].giaTrattenuto).toBeCloseTo(6021.08, 2);
    expect(res.righeConguaglio[0].saldo730).toBeCloseTo(944.989755, 4);
    expect(res.righeConguaglio[0].esito).toBe('A CREDITO');

    expect(res.righeConguaglio[1].dovutoAnnuo).toBeCloseTo(430.566179, 4);
    expect(res.righeConguaglio[1].giaTrattenuto).toBeCloseTo(413.18, 2);
    expect(res.righeConguaglio[1].saldo730).toBeCloseTo(-17.386179, 4);
    expect(res.righeConguaglio[1].esito).toBe('A DEBITO');

    expect(res.righeConguaglio[2].dovutoAnnuo).toBeCloseTo(200.571058, 4);
    expect(res.righeConguaglio[2].giaTrattenuto).toBeCloseTo(168.71, 2);
    expect(res.righeConguaglio[2].saldo730).toBeCloseTo(-31.861058, 4);
    expect(res.righeConguaglio[2].esito).toBe('A DEBITO');

    expect(res.totaleDovutoAnnuo).toBeCloseTo(5707.227483, 4);
    expect(res.totaleGiaTrattenuto).toBeCloseTo(6602.97, 2);
    expect(res.totaleSaldo730).toBeCloseTo(895.742517, 4);
    expect(res.esitoFinale730).toBe('RIMBORSO');
  });

  it('dynamically updates when voluntary FP, extra-plafond, and Riscatto change', () => {
    const data = createDefaultFinanzeData();
    data.inputs.extraDeducibilitaGiovani = 'Sì';
    data.inputs.extraPlafondFP = 3000; // capped at 2650 -> plafond = 7950
    data.inputs.versamentoVolontarioFP = 8000; // exceeds residual 6956.51
    data.inputs.tipologiaRiscattoLaurea = 'Nessuno';

    const res = computeFinanze(data);
    expect(res.fondoPensione.plafondMassimoTotale).toBeCloseTo(7950, 2);
    expect(res.fondoPensione.bonificoMaxResiduo).toBeCloseTo(6956.51, 2);
    expect(res.fondoPensione.deduzioneEffettivaFP).toBeCloseTo(6956.51, 2);
    expect(res.fondoPensione.eccedenzaNonDeducibile).toBeCloseTo(1043.49, 2);
    expect(res.deduzioneRiscattoLaurea).toBe(0);
    expect(res.redditoImponibileNetto).toBeCloseTo(33591.93 - 6956.51, 2);
    expect(res.aliquotaMarginale).toBe(0.23); // dropped below 28k!
  });

  it('normalizes partial or invalid persisted data safely', () => {
    const normalized = normalizeFinanzeData({ inputs: { versamentoVolontarioFP: 500, extraDeducibilitaGiovani: 'Sì' } });
    expect(normalized.inputs.versamentoVolontarioFP).toBe(500);
    expect(normalized.inputs.extraDeducibilitaGiovani).toBe('Sì');
    expect(normalized.cedolini).toHaveLength(12);
  });

  it('generates a valid multi-sheet OOXML .xlsx ZIP archive with live formulas', () => {
    const data = createDefaultFinanzeData();
    const bytes = buildFinanzeXlsxBytes(data);
    // ZIP magic bytes PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('xl/workbook.xml');
    expect(text).toContain('Riepilogo e 730');
    expect(text).toContain('Dettaglio Cedolini');
    expect(text).toContain('Fondo Pensione');
    expect(text).toContain('AVERAGE(B4:B15)');
    expect(text).toContain('SUM(E47:E49)');
    expect(text).toContain('MAX(0, B8-B12)');
  });
});
