import { describe, expect, it } from 'vitest';
import {
  applyPdfExtractionToProfile,
  buildExtraIncomeCuExtractionPrompt,
  buildFinanzeAuditPrompt,
  buildFinanzeCalculationPrompt,
  buildFinanzePdfExtractionPrompt,
  computeInputSummary,
  createDefaultFinanzeData,
  createDefaultYearProfile,
  createSimulationInProfile,
  deleteSimulationFromProfile,
  deleteYearFromWorkbook,
  normalizeFinanzeData,
  parseExtraIncomeCuExtractionResponse,
  parseFinanzeAiResponse,
  parseFinanzePdfExtractionResponse,
  parseItalianNumber,
  renameSimulationInProfile,
  selectSimulationInProfile,
  sumExtraIncomes,
  syncActiveSimulationInProfile,
} from '../finanzeEngine';
import { buildFinanzeXlsxBytes } from '../finanzeXlsxExport';

describe('finanzeEngine (simplified multi-year AI model)', () => {
  it('computes weighted annual RAL across monthly promotions and % / € pension contributions', () => {
    const profile = createDefaultYearProfile(2026);
    // Gen-Giu 34.000 €, Lug-Dic 38.000 € => media annua 36.000 €
    profile.ralMensili = [
      34000, 34000, 34000, 34000, 34000, 34000,
      38000, 38000, 38000, 38000, 38000, 38000,
    ];
    profile.fondoPensioneDipendente = { mode: 'percent', value: 1.5 }; // 540 €
    profile.fondoPensioneAzienda = { mode: 'amount', value: 720 };     // 720 €
    profile.fondoPensioneVolontario = 1000;

    const summary = computeInputSummary(profile);
    expect(summary.ralAnnuaEffettiva).toBeCloseTo(36000, 4);
    expect(summary.mesiLavorati).toBe(12);
    expect(summary.ralPeriodi).toHaveLength(2);
    expect(summary.ralPeriodi[0]).toMatchObject({ fromMonth: 'Gen', toMonth: 'Giu', months: 6, ral: 34000 });
    expect(summary.ralPeriodi[1]).toMatchObject({ fromMonth: 'Lug', toMonth: 'Dic', months: 6, ral: 38000 });
    expect(summary.fpDipendenteEuro).toBeCloseTo(540, 4);
    expect(summary.fpAziendaEuro).toBeCloseTo(720, 4);
    expect(summary.fpTotaleVersatoEuro).toBeCloseTo(2260, 4);
  });

  it('builds complete calculation and audit prompts containing all user inputs and target year', () => {
    const profile = createDefaultYearProfile(2027);
    profile.giorniLavoroDipendente = 300;
    profile.riscattoLaureaImporto = 2400;
    profile.riscattoLaureaTipo = 'ordinario';
    profile.speseSanitarie = 650;
    profile.altreSpeseDetraibili19 = 1200;
    profile.detrazioniDirette730 = 450;
    profile.altriRedditiImponibiliIrpef = 1500;

    const calcPrompt = buildFinanzeCalculationPrompt(profile);
    expect(calcPrompt.systemPrompt).toContain('2027');
    expect(calcPrompt.userMessage).toContain('300 giorni');
    expect(calcPrompt.userMessage).toContain('Ordinario');
    expect(calcPrompt.userMessage).toContain('650,00 €');
    expect(calcPrompt.userMessage).toContain('1.200,00 €');
    expect(calcPrompt.userMessage).toContain('450,00 €');
    expect(calcPrompt.userMessage).toContain('1.500,00 €');

    const auditPrompt = buildFinanzeAuditPrompt(profile, '', 'controlla_mancanze');
    expect(auditPrompt.userMessage).toContain('audit fiscale');
    expect(auditPrompt.userMessage).toContain('2027');
  });

  it('parses fenced JSON AI responses with breakdowns and gracefully falls back on plain prose', () => {
    const fencedJson = `Ecco il risultato richiesto:
\`\`\`json
{
  "redditoComplessivoBase": {
    "titolo": "Reddito complessivo annuo base",
    "totale": 32691.6,
    "formulaTestuale": "RAL (36.000,00 €) − INPS 9,19% (3.308,40 €) = 32.691,60 €",
    "voci": [
      { "nome": "RAL annua effettiva", "segno": "+", "valore": 36000 },
      { "nome": "Contributi INPS dipendente", "segno": "-", "valore": 3308.4 }
    ]
  },
  "redditoComplessivoImponibile": {
    "titolo": "Reddito complessivo imponibile",
    "totale": 31611.6,
    "formulaTestuale": "32.691,60 € − 1.080,00 € = 31.611,60 €",
    "voci": [
      { "nome": "Reddito complessivo base", "segno": "+", "valore": 32691.6 },
      { "nome": "Fondo Pensione deducibile", "segno": "-", "valore": 1080 }
    ]
  },
  "irpefLorda": {
    "titolo": "IRPEF lorda",
    "totale": 7631.83,
    "formulaTestuale": "28.000 × 23% + 3.611,60 × 33%",
    "voci": [
      { "nome": "1° scaglione (23%)", "segno": "+", "valore": 6440 },
      { "nome": "2° scaglione (33%)", "segno": "+", "valore": 1191.83 }
    ]
  },
  "totaleDetrazioni": {
    "titolo": "Totale detrazioni",
    "totale": 2450.0,
    "formulaTestuale": "Detrazione lavoro dipendente + spese",
    "voci": [{ "nome": "Detrazione lavoro dipendente", "segno": "+", "valore": 2450 }]
  },
  "irpefNetta": {
    "titolo": "IRPEF netta",
    "totale": 5181.83,
    "formulaTestuale": "7.631,83 € − 2.450,00 € = 5.181,83 €",
    "voci": [
      { "nome": "IRPEF lorda", "segno": "+", "valore": 7631.83 },
      { "nome": "Totale detrazioni", "segno": "-", "valore": 2450 }
    ]
  },
  "ottimizzazione": {
    "plafondFondoPensioneAnno": 5300,
    "versatoFondoPensioneTotale": 1080,
    "deducibileResiduoFondoPensione": 4220,
    "aliquotaMarginaleEffettivaPct": 38.5,
    "risparmioFiscaleAttuale": 415.8,
    "risparmioPotenzialeSaturandoFp": 1624.7,
    "strategiaConsigliata": "Satura il fondo pensione entro il 31/12.",
    "confrontoFpVsRiscatto": "Il fondo pensione offre maggiore liquidità fiscale.",
    "azioniSuggerite": []
  },
  "regoleApplicate": [
    { "ambito": "IRPEF 2026", "regola": "Aliquote 23% / 33% / 43%" }
  ],
  "controlliEMancanze": ["Verifica addizionali regionali e comunali."]
}
\`\`\``;

    const parsed = parseFinanzeAiResponse(fencedJson, {
      anno: 2026,
      provider: 'Gemini',
      model: 'gemini-3.8-flash',
      promptSnapshot: 'test',
    });
    expect(parsed.rawMarkdownFallback).toBeUndefined();
    expect(parsed.redditoComplessivoBase.totale).toBeCloseTo(32691.6, 2);
    expect(parsed.irpefNetta.totale).toBeCloseTo(5181.83, 2);
    expect(parsed.ottimizzazione.deducibileResiduoFondoPensione).toBeCloseTo(4220, 2);
    expect(parsed.regoleApplicate).toHaveLength(1);

    const fallback = parseFinanzeAiResponse('Risposta discorsiva senza JSON', {
      anno: 2026,
      provider: 'Groq',
      model: 'llama',
      promptSnapshot: 'test',
    });
    expect(fallback.rawMarkdownFallback).toBe('Risposta discorsiva senza JSON');
  });

  it('normalizes Italian numbers, migrates legacy v1 data, and generates valid .xlsx archive', () => {
    expect(parseItalianNumber('1.234,56 €')).toBeCloseTo(1234.56, 4);
    expect(parseItalianNumber('9,19%')).toBeCloseTo(9.19, 4);

    const migrated = normalizeFinanzeData({
      inputs: {
        versamentoVolontarioFp: 1500,
        speseMediche: 400,
        tipologiaRiscattoLaurea: 'Ordinario (Deducibile)',
        riscattoLaureaImporto: 2000,
      },
    });
    expect(migrated.version).toBe(2);
    expect(migrated.years['2026'].fondoPensioneVolontario).toBe(1500);
    expect(migrated.years['2026'].speseSanitarie).toBe(400);
    expect(migrated.years['2026'].riscattoLaureaTipo).toBe('ordinario');

    const fresh = createDefaultFinanzeData();
    const bytes = buildFinanzeXlsxBytes(fresh.years['2026']);
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'
    expect(bytes.length).toBeGreaterThan(2000);
  });

  it('builds PDF payslip extraction prompt, extracts full employee figures, and keeps non-employee extras manual', () => {
    const prompt = buildFinanzePdfExtractionPrompt({
      extractedPdfText: '=== FILE 1/1: cedolini_2026.pdf ===\nDicembre 2026 | Imponibile fiscale annuo 33.591,93 | CRAIPI dip 342,53 | CRAIPI az 650,96 | IRPEF trattenuta 5.721,40',
      fileNames: ['cedolini_2026.pdf'],
      currentYear: 2026,
    });
    expect(prompt.systemPrompt).toContain('imponibileFiscaleDipendente');
    expect(prompt.systemPrompt).toContain('bonusCuneoErogatoCedolini');
    expect(prompt.systemPrompt).toContain('PRIORITÀ E ANTI-DOPPIO CONTEGGIO');
    expect(prompt.systemPrompt).toContain('VERIFICA DI COERENZA E ALIQUOTA');
    expect(prompt.systemPrompt).toContain('detrazioniOneriCedolini');
    expect(prompt.systemPrompt).toContain('ATTENZIONE AI SEGNI NEI CONGUAGLI');
    expect(prompt.userMessage).toContain('"detrazioniOneriCedolini": 0.0');
    expect(prompt.userMessage).toContain('"bonusCuneoErogatoCedolini": 1000.0');
    expect(prompt.userMessage).toContain('cedolini_2026.pdf');

    const rawAiJson = `\`\`\`json
{
  "anno": 2026,
  "giorniLavoroDipendente": 365,
  "imponibileFiscaleDipendente": 33591.93,
  "ralAnnuaLorda": 37000,
  "mensilitaRilevate": 14,
  "ralMensili": [35000, 35000, 35000, 35000, 35000, 35000, 39000, 39000, 39000, 39000, 39000, 39000],
  "contributiInpsDipendente": 3408.07,
  "aliquotaInpsDipendente": 9.19,
  "fondoPensioneDipendente": { "mode": "amount", "value": 342.53 },
  "fondoPensioneAzienda": { "mode": "amount", "value": 650.96 },
  "irpefTrattenutaCedolini": 5721.4,
  "detrazioniApplicateCedolini": 2110.5,
  "detrazioniOneriCedolini": 1.98,
  "bonusCuneoErogatoCedolini": 1000.0,
  "addizionaleRegionaleTrattenuta": 520,
  "addizionaleComunaleTrattenuta": 240,
  "mesiRilevati": ["Gennaio", "Luglio", "Dicembre"],
  "sintesiEstrazione": "Letti 12 cedolini 2026 con conguaglio Dicembre.",
  "campiEstratti": [
    { "campo": "Imponibile fiscale annuo", "valore": "33.591,93 €", "fonte": "Conguaglio Dicembre" }
  ],
  "noteVerifica": []
}
\`\`\``;

    const extracted = parseFinanzePdfExtractionResponse(rawAiJson, {
      provider: 'Gemini',
      model: 'gemini-3.8-flash',
      fileNames: ['cedolini_2026.pdf'],
    });
    expect(extracted.anno).toBe(2026);
    expect(extracted.imponibileFiscaleDipendente).toBeCloseTo(33591.93, 2);
    expect(extracted.irpefTrattenutaCedolini).toBeCloseTo(5721.4, 2);
    expect(extracted.detrazioniOneriCedolini).toBeCloseTo(1.98, 2);
    expect(extracted.bonusCuneoErogatoCedolini).toBeCloseTo(1000, 2);
    expect(extracted.fondoPensioneDipendente).toEqual({ mode: 'amount', value: 342.53 });
    expect(extracted.fondoPensioneAzienda).toEqual({ mode: 'amount', value: 650.96 });

    const existing = createDefaultYearProfile(2026);
    existing.speseSanitarie = 800; // always manual
    existing.fondoPensioneVolontario = 1200; // always manual
    existing.riscattoLaureaImporto = 2500; // always manual

    const merged = applyPdfExtractionToProfile(existing, extracted);
    expect(merged.employmentInputMode).toBe('pdf');
    expect(merged.pdfEmploymentData?.imponibileFiscaleDipendente).toBeCloseTo(33591.93, 2);
    expect(merged.pdfEmploymentData?.detrazioniOneriCedolini).toBeCloseTo(1.98, 2);
    expect(merged.pdfEmploymentData?.bonusCuneoErogatoCedolini).toBeCloseTo(1000, 2);
    expect(merged.speseSanitarie).toBe(800);
    expect(merged.fondoPensioneVolontario).toBe(1200);
    expect(merged.riscattoLaureaImporto).toBe(2500);

    // Calculation prompt in PDF mode must pass the real payslip figures + manual extras
    const calcPrompt = buildFinanzeCalculationPrompt(merged);
    expect(calcPrompt.userMessage).toContain('33.591,93 €');
    expect(calcPrompt.userMessage).toContain('5.721,40 €');
    expect(calcPrompt.userMessage).toContain('1,98 €');
    expect(calcPrompt.userMessage).toContain('1.000,00 €');
    expect(calcPrompt.userMessage).toContain('800,00 €');
    expect(calcPrompt.userMessage).toContain('1.200,00 €');
    expect(calcPrompt.userMessage).toContain('2.500,00 €');

    // Persistence normalization preserves pdfEmploymentData and mode
    const rehydrated = normalizeFinanzeData({
      version: 2,
      updatedAt: '2026-12-29T10:00:00Z',
      activeYear: 2026,
      years: { '2026': merged },
    });
    expect(rehydrated.years['2026'].employmentInputMode).toBe('pdf');
    expect(rehydrated.years['2026'].pdfEmploymentData?.irpefTrattenutaCedolini).toBeCloseTo(5721.4, 2);
    expect(rehydrated.years['2026'].pdfEmploymentData?.detrazioniOneriCedolini).toBeCloseTo(1.98, 2);
    expect(rehydrated.years['2026'].pdfEmploymentData?.bonusCuneoErogatoCedolini).toBeCloseTo(1000, 2);
  });

  it('zeroes employee pension and income figures in PDF mode until payslips are extracted', () => {
    const profile = createDefaultYearProfile(2026);
    profile.employmentInputMode = 'pdf';
    profile.pdfEmploymentData = null;

    const summaryEmpty = computeInputSummary(profile);
    expect(summaryEmpty.hasPdfData).toBe(false);
    expect(summaryEmpty.ralAnnuaEffettiva).toBe(0);
    expect(summaryEmpty.inpsStimatoEuro).toBe(0);
    expect(summaryEmpty.fpDipendenteEuro).toBe(0);
    expect(summaryEmpty.fpAziendaEuro).toBe(0);
    expect(summaryEmpty.fpVolontarioEuro).toBe(0);
    expect(summaryEmpty.fpTotaleVersatoEuro).toBe(0);
    expect(summaryEmpty.redditoBaseStimatoEuro).toBe(0);

    profile.fondoPensioneVolontario = 1500;
    const summaryWithVol = computeInputSummary(profile);
    expect(summaryWithVol.fpTotaleVersatoEuro).toBe(1500);
    expect(buildFinanzeCalculationPrompt(profile).userMessage).toContain('nessun cedolino ancora caricato');
  });

  it('supports dynamic extra-income items (manual & CU PDF extraction) and migrates legacy numeric field', () => {
    // 1. Legacy single number migrates into 1 manual item
    const migrated = normalizeFinanzeData({
      version: 2,
      updatedAt: '2026-12-29T10:00:00Z',
      activeYear: 2026,
      years: {
        '2026': {
          anno: 2026,
          altriRedditiImponibiliIrpef: 4147.47,
        },
      },
    });
    expect(migrated.years['2026'].altriRedditiItems).toHaveLength(1);
    expect(migrated.years['2026'].altriRedditiItems[0].importo).toBeCloseTo(4147.47, 2);
    expect(migrated.years['2026'].altriRedditiImponibiliIrpef).toBeCloseTo(4147.47, 2);

    // 2. CU PDF extraction prompt + parser
    const cuPrompt = buildExtraIncomeCuExtractionPrompt({
      extractedPdfText:
        'CERTIFICAZIONE UNICA 2026 - Universita XYZ - Borsa di studio Master II livello\nPunto 2: 4.147,47 | Punto 21 Ritenute IRPEF: 953,92 | Punto 22 Addizionale regionale: 51,01',
      fileName: 'CU_Borsa_Master_2026.pdf',
      currentYear: 2026,
    });
    expect(cuPrompt.systemPrompt).toContain('ESCLUDI SEMPRE');
    expect(cuPrompt.userMessage).toContain('CU_Borsa_Master_2026.pdf');

    const extracted = parseExtraIncomeCuExtractionResponse(
      `\`\`\`json
{
  "categoria": "borsa_studio",
  "descrizione": "Borsa di studio Master II livello — Università XYZ",
  "importo": 4147.47,
  "tipoImporto": "lordo",
  "ritenutaIrpef": 953.92,
  "addizionaliTrattenute": 51.01,
  "giorniDetrazione": 180,
  "cuNote": "Letti CU punto 2 e punto 21 (esclusa IRAP)"
}
\`\`\``,
      'CU_Borsa_Master_2026.pdf'
    );
    expect(extracted.categoria).toBe('borsa_studio');
    expect(extracted.importo).toBeCloseTo(4147.47, 2);
    expect(extracted.ritenutaIrpef).toBeCloseTo(953.92, 2);

    // 3. Itemized calculation prompt + summary
    const profile = createDefaultYearProfile(2026);
    profile.altriRedditiItems = [
      {
        id: 'inc_1',
        mode: 'cu_pdf',
        ...extracted,
        cuFileName: 'CU_Borsa_Master_2026.pdf',
        cuExtractedAt: '2026-12-29T12:00:00Z',
      },
      {
        id: 'inc_2',
        mode: 'manual',
        categoria: 'prestazione_occasionale',
        descrizione: 'Consulenza occasionale',
        importo: 1000,
        tipoImporto: 'lordo',
        ritenutaIrpef: 200,
        addizionaliTrattenute: 0,
        giorniDetrazione: null,
        cuFileName: null,
        cuExtractedAt: null,
        cuNote: 'Ritenuta 20%',
      },
    ];
    profile.altriRedditiImponibiliIrpef = sumExtraIncomes(profile.altriRedditiItems);

    const summary = computeInputSummary(profile);
    expect(summary.altriRedditiTotaleEuro).toBeCloseTo(5147.47, 2);
    expect(summary.altriRedditiRitenuteIrpefEuro).toBeCloseTo(1153.92, 2);

    const promptText = buildFinanzeCalculationPrompt(profile).userMessage;
    expect(promptText).toContain('Borsa di studio Master II livello');
    expect(promptText).toContain('4.147,47 €');
    expect(promptText).toContain('953,92 €');
    expect(promptText).toContain('CU_Borsa_Master_2026.pdf');
    expect(promptText).toContain('Consulenza occasionale');
    expect(promptText).toContain('1.153,92 €');

    // 4. Mandatory universal tax checklist sits right before the JSON schema instructions
    const checklistIdx = promptText.indexOf('CHECKLIST OBBLIGATORIA DI CONTROLLO UNIVERSALE');
    const jsonIdx = promptText.indexOf('Restituisci ESCLUSIVAMENTE un JSON con questa struttura esatta:');
    expect(checklistIdx).toBeGreaterThan(-1);
    expect(jsonIdx).toBeGreaterThan(checklistIdx);
    expect(promptText).toContain('DIVIETO DI DOPPIA DEDUZIONE');
    expect(promptText).toContain("confronta sempre l'IRPEF netta ricalcolata (già al netto di TUTTE le detrazioni, incluso il taglio del cuneo fiscale) con l'IRPEF netta EFFETTIVA già versata");
    expect(promptText).toContain('COERENZA ARITMETICA DEL JSON');
  });

  it('supports multiple saved simulations per year (clone, empty, switch, rename, delete) and deleting years', () => {
    const data = createDefaultFinanzeData();
    const base2026 = data.years['2026'];
    expect(base2026.simulations).toHaveLength(1);
    expect(base2026.activeSimulationId).toBe(base2026.simulations[0].id);

    // Edit active simulation 1 and sync
    const editedSim1 = syncActiveSimulationInProfile({
      ...base2026,
      fondoPensioneVolontario: 1000,
      speseSanitarie: 450,
    });
    expect(editedSim1.simulations[0].snapshot.fondoPensioneVolontario).toBe(1000);

    // Create a 2nd simulation cloned from current
    const withClone = createSimulationInProfile(editedSim1, {
      name: 'Saturazione FP',
      mode: 'clone',
    });
    expect(withClone.simulations).toHaveLength(2);
    expect(withClone.fondoPensioneVolontario).toBe(1000);
    expect(withClone.speseSanitarie).toBe(450);
    const sim2Id = withClone.activeSimulationId;
    const sim1Id = withClone.simulations[0].id;
    expect(sim2Id).not.toBe(sim1Id);

    // Modify simulation 2 independently
    const editedSim2 = syncActiveSimulationInProfile({
      ...withClone,
      fondoPensioneVolontario: 4200,
    });

    // Create a 3rd empty simulation
    const withEmpty = createSimulationInProfile(editedSim2, {
      name: 'Scenario base vuoto',
      mode: 'empty',
    });
    expect(withEmpty.simulations).toHaveLength(3);
    expect(withEmpty.fondoPensioneVolontario).toBe(0);
    expect(withEmpty.speseSanitarie).toBe(0);
    const sim3Id = withEmpty.activeSimulationId;

    // Switch back to simulation 1 -> original values preserved
    const backTo1 = selectSimulationInProfile(withEmpty, sim1Id);
    expect(backTo1.activeSimulationId).toBe(sim1Id);
    expect(backTo1.fondoPensioneVolontario).toBe(1000);
    expect(backTo1.speseSanitarie).toBe(450);

    // Switch to simulation 2 -> independent values preserved
    const backTo2 = selectSimulationInProfile(backTo1, sim2Id);
    expect(backTo2.fondoPensioneVolontario).toBe(4200);

    // Rename simulation 2
    const renamed = renameSimulationInProfile(backTo2, sim2Id, 'FP Max 5.300 €');
    expect(renamed.simulations.find((s) => s.id === sim2Id)?.name).toBe('FP Max 5.300 €');

    // Persistence round-trip keeps all simulations and active selection
    const workbookWith2027 = {
      ...data,
      activeYear: 2027,
      years: {
        '2026': renamed,
        '2027': createDefaultYearProfile(2027),
      },
    };
    const rehydrated = normalizeFinanzeData(workbookWith2027);
    expect(rehydrated.years['2026'].simulations).toHaveLength(3);
    expect(rehydrated.years['2026'].activeSimulationId).toBe(sim2Id);
    expect(rehydrated.years['2026'].fondoPensioneVolontario).toBe(4200);

    // Delete simulation 2 (active) -> switches cleanly to remaining simulation
    const afterDelSim2 = deleteSimulationFromProfile(rehydrated.years['2026'], sim2Id);
    expect(afterDelSim2.simulations).toHaveLength(2);
    expect(afterDelSim2.activeSimulationId).toBe(sim1Id);
    expect(afterDelSim2.fondoPensioneVolontario).toBe(1000);

    // Delete simulation 3, then guard against deleting the last remaining simulation
    const afterDelSim3 = deleteSimulationFromProfile(afterDelSim2, sim3Id);
    expect(afterDelSim3.simulations).toHaveLength(1);
    const guardLastSim = deleteSimulationFromProfile(afterDelSim3, sim1Id);
    expect(guardLastSim.simulations).toHaveLength(1);

    // Delete active year 2027 -> switches activeYear cleanly to 2026
    const afterDelYear = deleteYearFromWorkbook(rehydrated, 2027);
    expect(Object.keys(afterDelYear.years)).toEqual(['2026']);
    expect(afterDelYear.activeYear).toBe(2026);

    // Guard against deleting the last remaining year
    const guardLastYear = deleteYearFromWorkbook(afterDelYear, 2026);
    expect(Object.keys(guardLastYear.years)).toEqual(['2026']);
    expect(guardLastYear.activeYear).toBe(2026);
  });

  it('builds native PDF attachment prompts for payslips and CU without text reconstruction', () => {
    const payslipPrompt = buildFinanzePdfExtractionPrompt({
      extractedPdfText: '',
      fileNames: ['cedolini_2026.pdf'],
      currentYear: 2026,
      hasBinaryAttachments: true,
    });
    expect(payslipPrompt.userMessage).toContain('documenti PDF nativi');
    expect(payslipPrompt.userMessage).not.toContain('Contenuto testuale estratto');

    const cuPrompt = buildExtraIncomeCuExtractionPrompt({
      extractedPdfText: '',
      fileName: 'CU_2026.pdf',
      currentYear: 2026,
      hasMultimodalAttachment: true,
    });
    expect(cuPrompt.userMessage).toContain('documento PDF nativo');
    expect(cuPrompt.userMessage).not.toContain('TESTO ESTRATTO DAL PDF');
  });

  it('omits coded Passaggio 1 payslip numbers when Passaggio 2 re-reads directly from attached PDFs while keeping checklist and JSON schema verbatim', () => {
    const profile = createDefaultYearProfile(2026);
    profile.employmentInputMode = 'pdf';
    profile.fondoPensioneVolontario = 1500;
    profile.speseSanitarie = 400;
    profile.pdfEmploymentData = {
      anno: 2026,
      giorniLavoroDipendente: 365,
      imponibileFiscaleDipendente: 33591.93,
      ralAnnuaLorda: 37000,
      mensilitaRilevate: 14,
      ralMensili: Array(12).fill(37000),
      contributiInpsDipendente: 3408.07,
      aliquotaInpsDipendente: 9.19,
      fondoPensioneDipendente: { mode: 'amount', value: 342.53 },
      fondoPensioneAzienda: { mode: 'amount', value: 650.96 },
      irpefTrattenutaCedolini: 5721.4,
      detrazioniApplicateCedolini: 2110.5,
      detrazioniOneriCedolini: 0,
      bonusCuneoErogatoCedolini: 1000,
      addizionaleRegionaleTrattenuta: 520,
      addizionaleComunaleTrattenuta: 240,
      mesiRilevati: ['Dicembre'],
      sintesiEstrazione: 'Sintesi pass 1',
      campiEstratti: [],
      noteVerifica: [],
      fileNames: ['cedolini_2026.pdf'],
      extractedAt: '2026-12-30T09:00:00Z',
      provider: 'Gemini',
      model: 'gemini-2.5-flash',
    };

    const calc = buildFinanzeCalculationPrompt(profile, {
      directPayslipPdfNames: ['cedolini_2026.pdf'],
    });
    // Must instruct reading directly from PDFs and NOT include coded Passaggio 1 numbers
    expect(calc.userMessage).toContain('leggi TUTTI i dati reali del lavoro dipendente direttamente dai file PDF dei cedolini allegati (cedolini_2026.pdf)');
    expect(calc.userMessage).not.toContain('33.591,93 €');
    expect(calc.userMessage).not.toContain('5.721,40 €');
    expect(calc.userMessage).not.toContain('Sintesi pass 1');
    // Must still include manual Section 2 fields
    expect(calc.userMessage).toContain('1.500,00 €');
    expect(calc.userMessage).toContain('400,00 €');
    // Must preserve mandatory universal checklist + JSON schema verbatim
    const checklistIdx = calc.userMessage.indexOf('CHECKLIST OBBLIGATORIA DI CONTROLLO UNIVERSALE');
    const jsonIdx = calc.userMessage.indexOf('Restituisci ESCLUSIVAMENTE un JSON con questa struttura esatta:');
    expect(checklistIdx).toBeGreaterThan(-1);
    expect(jsonIdx).toBeGreaterThan(checklistIdx);
    expect(calc.userMessage).toContain("IRPEF netta EFFETTIVA già versata");
  });

  it('expires locally stored payslip PDF records after 1 hour (FINANZE_PDF_TTL_MS)', async () => {
    const { FINANZE_PDF_TTL_MS, isPdfRecordExpired, resolveRecordExpiresAt } = await import(
      '../finanzePdfStorage'
    );
    expect(FINANZE_PDF_TTL_MS).toBe(60 * 60 * 1000);
    const t0 = 1_700_000_000_000;
    const rec = { updatedAt: t0, expiresAt: t0 + FINANZE_PDF_TTL_MS };
    expect(resolveRecordExpiresAt(rec)).toBe(t0 + 3_600_000);
    expect(isPdfRecordExpired(rec, t0 + 59 * 60 * 1000)).toBe(false);
    expect(isPdfRecordExpired(rec, t0 + 60 * 60 * 1000)).toBe(true);
    // Legacy record without explicit expiresAt falls back to updatedAt + 1h
    const legacy = { updatedAt: t0 };
    expect(isPdfRecordExpired(legacy, t0 + 59 * 60 * 1000)).toBe(false);
    expect(isPdfRecordExpired(legacy, t0 + 60 * 60 * 1000 + 1)).toBe(true);
  });
});
