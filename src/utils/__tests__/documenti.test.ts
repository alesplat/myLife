import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  ensurePdfExtension,
  mergeDocumentiData,
  normalizeDocumentiData,
  type DocumentiSyncedData,
  type PdfAnnotation,
} from '../documentiEngine';
import { exportAnnotatedPdf } from '../documentiPdfExport';
import {
  DriveSyncError,
  mergeDriveUiSettings,
  webListGoogleDriveFolders,
} from '../../services/webOAuth';
import type { UiSettings } from '../../types';

// Minimal valid 1x1 transparent PNG
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('documentiEngine', () => {
  it('normalizes filenames with .pdf extension', () => {
    expect(ensurePdfExtension('Contratto_2027')).toBe('Contratto_2027.pdf');
    expect(ensurePdfExtension('Fattura.PDF')).toBe('Fattura.PDF');
    expect(ensurePdfExtension('   ')).toBe('documento.pdf');
  });

  it('merges saved images and saved documents across devices without clobbering', () => {
    const local: DocumentiSyncedData = {
      updatedAt: '2027-01-01T10:05:00.000Z',
      savedImages: [
        {
          id: 'img_firma',
          name: 'Firma aggiornata',
          dataUrl: SAMPLE_PNG_DATA_URL,
          width: 300,
          height: 120,
          createdAt: '2027-01-01T09:00:00.000Z',
          updatedAt: '2027-01-01T10:05:00.000Z',
        },
        {
          id: 'img_local_only',
          name: 'Timbro',
          dataUrl: SAMPLE_PNG_DATA_URL,
          width: 200,
          height: 200,
          createdAt: '2027-01-01T10:01:00.000Z',
          updatedAt: '2027-01-01T10:01:00.000Z',
        },
      ],
      savedDocuments: [
        {
          id: 'doc_1',
          name: 'Contratto.pdf',
          sizeBytes: 12345,
          pageCount: 2,
          annotations: [],
          createdAt: '2027-01-01T09:00:00.000Z',
          updatedAt: '2027-01-01T09:30:00.000Z',
        },
      ],
    };

    const remote: DocumentiSyncedData = {
      updatedAt: '2027-01-01T10:04:00.000Z',
      savedImages: [
        {
          id: 'img_firma',
          name: 'Firma vecchia',
          dataUrl: SAMPLE_PNG_DATA_URL,
          width: 300,
          height: 120,
          createdAt: '2027-01-01T09:00:00.000Z',
          updatedAt: '2027-01-01T09:10:00.000Z',
        },
        {
          id: 'img_remote_only',
          name: 'Logo',
          dataUrl: SAMPLE_PNG_DATA_URL,
          width: 150,
          height: 150,
          createdAt: '2027-01-01T10:04:00.000Z',
          updatedAt: '2027-01-01T10:04:00.000Z',
        },
      ],
      savedDocuments: [
        {
          id: 'doc_1',
          name: 'Contratto.pdf',
          sizeBytes: 12345,
          pageCount: 2,
          annotations: [],
          createdAt: '2027-01-01T09:00:00.000Z',
          updatedAt: '2027-01-01T10:04:00.000Z',
          deleted: true,
          deletedAt: '2027-01-01T10:04:00.000Z',
        },
      ],
    };

    const merged = mergeDocumentiData(local, remote)!;
    expect(merged.savedImages).toHaveLength(3);
    expect(merged.savedImages.find((i) => i.id === 'img_firma')?.name).toBe('Firma aggiornata');
    expect(merged.savedImages.find((i) => i.id === 'img_local_only')?.name).toBe('Timbro');
    expect(merged.savedImages.find((i) => i.id === 'img_remote_only')?.name).toBe('Logo');
    // Remote tombstone is newer than local doc_1
    expect(merged.savedDocuments.find((d) => d.id === 'doc_1')?.deleted).toBe(true);
  });

  it('drops invalid annotations and clamps out-of-range coordinates during normalization', () => {
    const normalized = normalizeDocumentiData({
      updatedAt: '2027-01-01T12:00:00.000Z',
      savedImages: [],
      savedDocuments: [
        {
          id: 'doc_a',
          name: 'Test.pdf',
          sizeBytes: 1000,
          pageCount: 1,
          annotations: [
            {
              id: 't1',
              type: 'text',
              pageIndex: 0,
              x: -0.5,
              y: 0.2,
              width: 0.3,
              height: 0.1,
              text: 'Ciao mondo',
              fontSize: 999,
              fontFamily: 'times',
              color: '#dc2626',
            },
            { id: 'bad', type: 'unknown', pageIndex: 0 },
          ],
          createdAt: '2027-01-01T12:00:00.000Z',
          updatedAt: '2027-01-01T12:00:00.000Z',
        },
      ],
    });
    expect(normalized.savedDocuments[0].annotations).toHaveLength(1);
    const ann = normalized.savedDocuments[0].annotations[0];
    expect(ann.type).toBe('text');
    if (ann.type === 'text') {
      expect(ann.x).toBe(0);
      expect(ann.fontSize).toBe(72);
      expect(ann.fontFamily).toBe('times');
    }
  });
});

describe('documentiPdfExport', () => {
  it('exports a valid PDF containing highlights, styled Italian text boxes, and embedded images', async () => {
    const srcDoc = await PDFDocument.create();
    srcDoc.addPage([595, 842]);
    srcDoc.addPage([595, 842]);
    const srcBytes = await srcDoc.save();

    const savedImages = [
      {
        id: 'saved_sig',
        name: 'Firma',
        dataUrl: SAMPLE_PNG_DATA_URL,
        width: 100,
        height: 40,
        createdAt: '2027-01-01T10:00:00.000Z',
        updatedAt: '2027-01-01T10:00:00.000Z',
      },
    ];

    const annotations: PdfAnnotation[] = [
      {
        id: 'hl_rect',
        type: 'highlight',
        pageIndex: 0,
        mode: 'rect',
        color: '#fde047',
        opacity: 0.42,
        x: 0.1,
        y: 0.12,
        width: 0.5,
        height: 0.04,
      },
      {
        id: 'hl_free',
        type: 'highlight',
        pageIndex: 0,
        mode: 'freehand',
        color: '#86efac',
        opacity: 0.42,
        x: 0.1,
        y: 0.2,
        width: 0.4,
        height: 0.05,
        strokeWidth: 0.024,
        points: [
          { x: 0.12, y: 0.22 },
          { x: 0.3, y: 0.23 },
          { x: 0.48, y: 0.22 },
        ],
      },
      {
        id: 'txt_it',
        type: 'text',
        pageIndex: 0,
        x: 0.1,
        y: 0.35,
        width: 0.5,
        height: 0.12,
        text: 'Approvato: sì, perché costa 150 € (è definitivo!)',
        fontSize: 16,
        fontFamily: 'times',
        color: '#1d4ed8',
        bold: true,
        italic: true,
      },
      {
        id: 'img_saved',
        type: 'image',
        pageIndex: 1,
        x: 0.55,
        y: 0.72,
        width: 0.25,
        height: 0.1,
        savedImageId: 'saved_sig',
        label: 'Firma',
      },
    ];

    const outBytes = await exportAnnotatedPdf(srcBytes, annotations, savedImages);
    expect(outBytes.byteLength).toBeGreaterThan(srcBytes.byteLength);

    const parsedOut = await PDFDocument.load(outBytes);
    expect(parsedOut.getPageCount()).toBe(2);
  });
});

describe('mergeDriveUiSettings with Documenti & section visibility', () => {
  it('merges documentiData and preserves environment visibility preferences', () => {
    const baseSettings: UiSettings = {
      updatedAt: '2027-01-01T10:00:00.000Z',
      hideGiornataDaysWithoutNotes: false,
      theme: 'light',
      uiFontScale: 'default',
      defaultNoteFontSize: 13,
      defaultNoteFontFamily: 'default',
      defaultNoteLineHeight: '1.2',
      sectionSortMode: 'manual',
      noteSortModesBySection: {},
      sidebarWidth: 196,
      notesColWidth: 266,
      eventTitleOverrides: {},
      eventTimeOverrides: {},
      hiddenEventIds: [],
      googleCalendars: [{ id: 'primary', provider: 'google' }],
      environments: [
        {
          id: 'env_lavoro',
          name: 'Lavoro',
          preferences: { hideFinanzeSection: true, hideDocumentiSection: false },
          preferencesUpdatedAt: '2027-01-01T11:00:00.000Z',
        },
      ],
      activeEnvironmentId: 'env_lavoro',
      documentiData: {
        updatedAt: '2027-01-01T10:00:00.000Z',
        savedImages: [
          {
            id: 'img_a',
            name: 'Firma A',
            dataUrl: SAMPLE_PNG_DATA_URL,
            width: 100,
            height: 50,
            createdAt: '2027-01-01T10:00:00.000Z',
            updatedAt: '2027-01-01T10:00:00.000Z',
          },
        ],
        savedDocuments: [],
      },
    };

    const remoteSettings: UiSettings = {
      ...baseSettings,
      updatedAt: '2027-01-01T10:30:00.000Z',
      environments: [
        {
          id: 'env_lavoro',
          name: 'Lavoro',
          preferences: { hideFinanzeSection: false },
          preferencesUpdatedAt: '2027-01-01T09:00:00.000Z',
        },
      ],
      documentiData: {
        updatedAt: '2027-01-01T10:30:00.000Z',
        savedImages: [
          {
            id: 'img_b',
            name: 'Timbro B',
            dataUrl: SAMPLE_PNG_DATA_URL,
            width: 100,
            height: 100,
            createdAt: '2027-01-01T10:30:00.000Z',
            updatedAt: '2027-01-01T10:30:00.000Z',
          },
        ],
        savedDocuments: [],
      },
    };

    const merged = mergeDriveUiSettings(baseSettings, remoteSettings, false);
    expect(merged.documentiData?.savedImages).toHaveLength(2);
    expect(merged.environments[0].preferences?.hideFinanzeSection).toBe(true);
  });

  it('maps Google Drive HTTP 403 requested spaces error to DriveSyncError permission', async () => {
    localStorage.setItem(
      'giorno_web_google_token_v2',
      JSON.stringify({
        accessToken: 'appdata-only-token',
        accountId: 'google-sub-A',
        expiresAt: Date.now() + 3600_000,
        email: 'user@example.com',
      })
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'The granted scopes do not give access to all of the requested spaces.',
            errors: [
              {
                message: 'The granted scopes do not give access to all of the requested spaces.',
                domain: 'global',
                reason: 'forbidden',
              },
            ],
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );
    try {
      let caught: unknown;
      try {
        await webListGoogleDriveFolders('', '', 'root', '');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(DriveSyncError);
      expect((caught as DriveSyncError).kind).toBe('permission');
    } finally {
      fetchSpy.mockRestore();
      localStorage.removeItem('giorno_web_google_token_v2');
    }
  });
});
