import { describe, it, expect } from 'vitest';
import {
  mergeNoteVersions,
  recordNoteBase,
  recoverNoteAfterRemotePurge,
  type NoteSyncBase,
} from '../noteRevisions';
import { mergeByUpdatedAt, mergeDriveUiSettings } from '../webOAuth';
import {
  appendDateBlockToHtml,
  extractSyncedDateBlocks,
  reconcileSyncedNotes,
} from '../../utils/dateBlockSync';
import type { Note, UiSettings } from '../../types';

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    sectionId: 'giornata',
    environmentId: 'env_lavoro',
    dateIso: '2026-12-21',
    title: 'Titolo base',
    contentHtml: '<p>Contenuto base</p>',
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T09:00:00.000Z',
    ...overrides,
  };
}

function makeUiSettings(overrides: Partial<UiSettings> = {}): UiSettings {
  return {
    updatedAt: '2026-12-21T09:00:00.000Z',
    hideGiornataDaysWithoutNotes: false,
    theme: 'light',
    surfaceTintMode: 'dynamic',
    staticSurfaceColor: 'neutral',
    uiFontScale: 'default',
    defaultNoteFontSize: 15,
    defaultNoteFontFamily: 'Inter',
    defaultNoteLineHeight: '1.5',
    sectionSortMode: 'manual',
    noteSortModesBySection: {},
    sidebarWidth: 240,
    notesColWidth: 320,
    eventTitleOverrides: {},
    eventTimeOverrides: {},
    hiddenEventIds: [],
    googleCalendars: [],
    environments: [
      {
        id: 'env_lavoro',
        name: 'Lavoro',
        preferences: { theme: 'light' },
        preferencesUpdatedAt: '2026-12-21T09:00:00.000Z',
      },
    ],
    activeEnvironmentId: 'env_lavoro',
    ...overrides,
  };
}

describe('noteRevisions — 3-way merge & conflict preservation', () => {
  it('fast-forwards cleanly when one note is a direct descendant of the other', () => {
    const v1 = makeNote({ updatedAt: '2026-12-21T09:00:00.000Z', contentHtml: '<p>v1</p>' });
    const base1 = recordNoteBase(v1);

    const v2 = makeNote({ updatedAt: '2026-12-21T10:00:00.000Z', contentHtml: '<p>v2</p>' });
    const base2 = recordNoteBase(v2, base1);

    const merged = mergeNoteVersions(v1, v2, base1, base2);
    expect(merged.other).toBeUndefined();
    expect(merged.note.contentHtml).toBe('<p>v2</p>');
    expect(merged.base.version).toBe('2026-12-21T10:00:00.000Z');
  });

  it('merges without creating a conflict copy when divergent edits have equivalent content', () => {
    const base0: NoteSyncBase = { version: '2026-12-21T08:00:00.000Z', ancestors: [] };
    const local = makeNote({
      updatedAt: '2026-12-21T10:00:00.000Z',
      contentHtml: '<div data-type="date-section" data-sync-group="g1" data-sync-updated-at="2026-12-21T10:00:00.000Z"><p>uguale</p></div>',
    });
    const remote = makeNote({
      updatedAt: '2026-12-21T10:05:00.000Z',
      contentHtml: '<div data-type="date-section" data-sync-group="g1" data-sync-updated-at="2026-12-21T10:05:00.000Z"><p>uguale</p></div>',
    });

    const merged = mergeNoteVersions(
      local,
      remote,
      recordNoteBase(local, base0),
      recordNoteBase(remote, base0)
    );
    expect(merged.other).toBeUndefined();
    expect(merged.note.updatedAt).toBe('2026-12-21T10:05:00.000Z');
    expect(merged.base.ancestors).toContain('2026-12-21T10:00:00.000Z');
  });

  it('creates an unlinked conflict copy when two offline edits diverge', () => {
    const base0: NoteSyncBase = { version: '2026-12-21T08:00:00.000Z', ancestors: [] };
    const local = makeNote({
      title: 'Riunione',
      updatedAt: '2026-12-21T10:00:00.000Z',
      syncGroupId: 'grp-1',
      pinned: true,
      contentHtml:
        '<div data-type="date-section" data-date="2026-12-21" data-sync-group="grp-1"><p>Edit PC offline</p></div>',
    });
    const remote = makeNote({
      title: 'Riunione',
      updatedAt: '2026-12-21T10:15:00.000Z',
      syncGroupId: 'grp-1',
      contentHtml: '<p>Edit iPhone offline</p>',
    });

    const merged = mergeNoteVersions(
      local,
      remote,
      recordNoteBase(local, base0),
      recordNoteBase(remote, base0)
    );

    expect(merged.note.contentHtml).toBe('<p>Edit iPhone offline</p>');
    expect(merged.other).toBeDefined();
    expect(merged.other?.id).toContain('conflict:note-1:');
    expect(merged.other?.title).toBe('Riunione (versione in conflitto)');
    expect(merged.other?.syncGroupId).toBeNull();
    expect(merged.other?.linkedEvent).toBeNull();
    expect(merged.other?.pinned).toBe(false);
    expect(merged.other?.deleted).toBe(false);
    // Embedded date-block sync link must be stripped on conflict copy so it cannot overwrite the live note
    expect(merged.other?.contentHtml).not.toContain('data-sync-group');
    expect(merged.other?.contentHtml).toContain('Edit PC offline');
  });

  it('recovers a locally edited note after a remote permanent purge without losing content', () => {
    const note = makeNote({
      id: 'purged-1',
      sectionId: 'sec-custom',
      title: 'Appunti importanti',
      syncGroupId: 'grp-9',
      deleted: true,
      contentHtml:
        '<div data-type="date-section" data-date="2026-12-21" data-sync-group="grp-9"><p>Testo salvato</p></div>',
    });

    const recovered = recoverNoteAfterRemotePurge(note, 'env_lavoro');
    expect(recovered.id).toBe('recovered:purged-1:2026-12-21T09:00:00.000Z');
    expect(recovered.title).toBe('Appunti importanti (versione recuperata)');
    expect(recovered.sectionId).toBe('giornata');
    expect(recovered.deleted).toBe(false);
    expect(recovered.syncGroupId).toBeNull();
    expect(recovered.contentHtml).not.toContain('data-sync-group');
    expect(recovered.contentHtml).toContain('Testo salvato');
  });
});

describe('webOAuth — mergeByUpdatedAt & mergeDriveUiSettings', () => {
  it('picks the newer timestamp and breaks equal-timestamp ties in favor of richer content', () => {
    const older = makeNote({ id: 'n1', updatedAt: '2026-12-21T09:00:00.000Z', contentHtml: '<p>old</p>' });
    const newer = makeNote({ id: 'n1', updatedAt: '2026-12-21T09:30:00.000Z', contentHtml: '<p>new</p>' });

    const emptyTie = makeNote({ id: 'n2', updatedAt: '2026-12-21T10:00:00.000Z', contentHtml: '<p></p>' });
    const richTie = makeNote({ id: 'n2', updatedAt: '2026-12-21T10:00:00.000Z', contentHtml: '<p>Contenuto vero</p>' });

    const merged = mergeByUpdatedAt([older, emptyTie], [newer, richTie]);
    const byId = new Map(merged.map((n) => [n.id, n]));

    expect(byId.get('n1')?.contentHtml).toBe('<p>new</p>');
    expect(byId.get('n2')?.contentHtml).toBe('<p>Contenuto vero</p>');
  });

  it('merges UI settings preserving independent AI preferences and per-environment preferences', () => {
    const local = makeUiSettings({
      updatedAt: '2026-12-21T11:00:00.000Z',
      theme: 'dark',
      aiPreferences: {
        provider: 'gemini',
        audioProvider: 'groq',
        groqModel: 'openai/gpt-oss-120b',
        groqAudioModel: 'whisper-large-v3-turbo',
        groqThinkingLevel: 'low',
        geminiModel: 'gemini-2.5-flash',
        geminiAudioModel: 'gemini-2.5-flash',
        geminiThinkingLevel: 'low',
        updatedAt: '2026-12-21T09:00:00.000Z',
      },
      environments: [
        {
          id: 'env_lavoro',
          name: 'Lavoro',
          preferences: { theme: 'dark', uiFontScale: 'small' },
          preferencesUpdatedAt: '2026-12-21T09:00:00.000Z',
        },
      ],
    });

    const remote = makeUiSettings({
      updatedAt: '2026-12-21T10:00:00.000Z',
      theme: 'light',
      aiPreferences: {
        provider: 'gemini',
        audioProvider: 'groq',
        groqModel: 'openai/gpt-oss-120b',
        groqAudioModel: 'whisper-large-v3-turbo',
        groqThinkingLevel: 'low',
        geminiModel: 'gemma-3-27b-it',
        geminiAudioModel: 'gemini-2.5-flash',
        geminiThinkingLevel: 'low',
        updatedAt: '2026-12-21T10:30:00.000Z',
      },
      environments: [
        {
          id: 'env_lavoro',
          name: 'Lavoro',
          preferences: { theme: 'light', uiFontScale: 'large' },
          preferencesUpdatedAt: '2026-12-21T10:45:00.000Z',
        },
      ],
    });

    const merged = mergeDriveUiSettings(local, remote);
    // Global winner is local (11:00 > 10:00), but newer remote AI & env prefs survive
    expect(merged.theme).toBe('dark');
    expect(merged.aiPreferences?.geminiModel).toBe('gemma-3-27b-it');
    expect(merged.environments[0].preferences?.uiFontScale).toBe('large');
  });
});

describe('dateBlockSync — reconcileSyncedNotes', () => {
  it('propagates newer Giornata edits into an embedded DateSectionBlock', () => {
    const giornataNote = makeNote({
      id: 'g-1',
      sectionId: 'giornata',
      syncGroupId: 'sync-abc',
      title: 'Titolo aggiornato',
      contentHtml: '<p>Nuovo testo da Giornata</p>',
      updatedAt: '2026-12-21T12:00:00.000Z',
    });

    const sectionHtml = appendDateBlockToHtml('<p>Intro sezione</p>', {
      dateIso: '2026-12-21',
      title: 'Titolo vecchio',
      innerHtml: '<p>Testo vecchio</p>',
      syncGroupId: 'sync-abc',
      syncUpdatedAt: '2026-12-21T10:00:00.000Z',
    });
    const sectionNote = makeNote({
      id: 's-1',
      sectionId: 'sec-progetti',
      title: 'Progetto Alpha',
      contentHtml: sectionHtml,
      updatedAt: '2026-12-21T10:00:00.000Z',
    });

    const { notes, changedIds } = reconcileSyncedNotes([giornataNote, sectionNote]);
    expect(changedIds).toEqual(['s-1']);

    const updatedSection = notes.find((n) => n.id === 's-1')!;
    const blocks = extractSyncedDateBlocks(updatedSection.contentHtml);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].title).toBe('Titolo aggiornato');
    expect(blocks[0].innerHtml).toBe('<p>Nuovo testo da Giornata</p>');
    expect(blocks[0].syncUpdatedAt).toBe('2026-12-21T12:00:00.000Z');
  });

  it('propagates newer stamped DateSectionBlock edits back to the Giornata note', () => {
    const giornataNote = makeNote({
      id: 'g-2',
      sectionId: 'giornata',
      syncGroupId: 'sync-xyz',
      title: 'Vecchio titolo',
      contentHtml: '<p>Vecchio testo</p>',
      updatedAt: '2026-12-21T09:00:00.000Z',
    });

    const sectionHtml = appendDateBlockToHtml('<p>Header</p>', {
      dateIso: '2026-12-21',
      title: 'Modificato nella sezione',
      innerHtml: '<p>Nuovo testo nel blocco</p>',
      syncGroupId: 'sync-xyz',
      syncUpdatedAt: '2026-12-21T14:00:00.000Z',
    });
    const sectionNote = makeNote({
      id: 's-2',
      sectionId: 'sec-progetti',
      title: 'Progetto Beta',
      contentHtml: sectionHtml,
      updatedAt: '2026-12-21T14:00:00.000Z',
    });

    const { notes, changedIds } = reconcileSyncedNotes([giornataNote, sectionNote]);
    expect(changedIds).toEqual(['g-2']);

    const updatedGiornata = notes.find((n) => n.id === 'g-2')!;
    expect(updatedGiornata.title).toBe('Modificato nella sezione');
    expect(updatedGiornata.contentHtml).toBe('<p>Nuovo testo nel blocco</p>');
  });

  it('does not let an unstamped embedded block overwrite a standalone Giornata note', () => {
    const giornataNote = makeNote({
      id: 'g-3',
      sectionId: 'giornata',
      syncGroupId: 'sync-legacy',
      title: 'Testo buono',
      contentHtml: '<p>Contenuto buono</p>',
      updatedAt: '2026-12-21T09:00:00.000Z',
    });

    const sectionNote = makeNote({
      id: 's-3',
      sectionId: 'sec-progetti',
      title: 'Progetto Gamma',
      // No data-sync-updated-at on block, even though parent note has newer updatedAt
      contentHtml:
        '<p>Modifica fuori dal blocco</p><div data-type="date-section" data-date="2026-12-21" data-title="Vecchio" data-sync-group="sync-legacy"><p>Vecchio blocco</p></div>',
      updatedAt: '2026-12-21T16:00:00.000Z',
    });

    const { notes, changedIds } = reconcileSyncedNotes([giornataNote, sectionNote]);
    expect(changedIds).toEqual(['s-3']);
    expect(notes.find((n) => n.id === 'g-3')?.contentHtml).toBe('<p>Contenuto buono</p>');
  });
});
