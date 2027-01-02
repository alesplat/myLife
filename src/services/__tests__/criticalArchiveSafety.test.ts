import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '../../types';
import type { StoredDocumentPdf } from '../../utils/documentiPdfStorage';

const store = vi.hoisted(() => ({
  state: undefined as { generation: number; metadata: unknown } | undefined,
  notes: [] as Note[],
  fail: false,
  pdfs: [] as StoredDocumentPdf[],
  markUploaded: vi.fn(),
  markDeleted: vi.fn(),
  queueDeletion: vi.fn(),
}));

vi.mock('../webNoteStore', () => ({
  createWebNoteStore: () => ({
    read: async (knownGeneration?: number) => ({
      state: structuredClone(store.state),
      notes: store.state && store.state.generation !== knownGeneration
        ? structuredClone(store.notes) : undefined,
    }),
    write: async (generation: number, metadata: unknown, changed: Note[], removed: string[], clear = false) => {
      if (store.fail) throw new Error('IndexedDB write failed');
      if (generation !== (store.state?.generation ?? 0)) return false;
      const ids = new Set([...removed, ...changed.map((n) => n.id)]);
      store.notes = structuredClone([...(clear ? [] : store.notes.filter((n) => !ids.has(n.id))), ...changed]);
      store.state = { generation: generation + 1, metadata: structuredClone(metadata) };
      return true;
    },
  }),
}));

vi.mock('../../utils/documentiPdfStorage', () => ({
  clearAllDocumentPdfBytes: vi.fn(),
  listPendingDocumentPdfs: async () => store.pdfs,
  markDocumentPdfUploaded: store.markUploaded,
  markDocumentPdfDeleted: store.markDeleted,
  queueDocumentPdfDeletion: store.queueDeletion,
}));

import { backend, UI_SETTINGS_SAVE_FAILED_EVENT } from '../backend';

const timestamp = '2026-01-01T12:00:00.000Z';
const makeNote = (id: string, deleted = false): Note => ({
  id, sectionId: 'giornata', title: id, dateIso: '2026-01-01',
  contentHtml: `<p>${id}</p>`, createdAt: timestamp, updatedAt: timestamp, deleted,
});

describe('Critical archive operations', () => {
  beforeEach(() => {
    store.fail = false;
    store.pdfs = [];
    vi.restoreAllMocks();
    store.markUploaded.mockClear();
    store.markDeleted.mockClear();
    store.queueDeletion.mockClear();
  });

  it('keeps legacy note typography unchanged if the write fails, then saves it on retry', async () => {
    const note = await backend.upsertNote(makeNote('typography-freeze'));
    store.fail = true;
    await expect(backend.freezeLegacyNotesTypography(
      { defaultFontSize: 13 }, new Set([note.id])
    )).rejects.toThrow('IndexedDB write failed');
    store.fail = false;
    expect((await backend.listAllNotes()).find((n) => n.id === note.id)?.defaultFontSize).toBeUndefined();
    await backend.freezeLegacyNotesTypography({ defaultFontSize: 13 }, new Set([note.id]));
    expect((await backend.listAllNotes()).find((n) => n.id === note.id)?.defaultFontSize).toBe(13);
  });

  it('does not purge the source when the destination disappeared', async () => {
    const source = await backend.upsertNote(makeNote('move-source'));
    const target = await backend.upsertNote(makeNote('move-target'));
    await backend.permanentlyDeleteNote(target.id);
    await expect(backend.transferNoteContentAndPurge(source, target, '<p>merged</p>')).rejects.toThrow();
    expect((await backend.listAllNotes()).find((n) => n.id === source.id)?.contentHtml).toBe(source.contentHtml);
  });

  it('atomically moves content and purges the source only after commit', async () => {
    const source = await backend.upsertNote(makeNote('atomic-source'));
    const target = await backend.upsertNote(makeNote('atomic-target'));
    store.fail = true;
    await expect(backend.transferNoteContentAndPurge(source, target, '<p>merged</p>')).rejects.toThrow();
    store.fail = false;
    expect((await backend.listAllNotes()).find((n) => n.id === source.id)).toBeDefined();
    expect((await backend.listAllNotes()).find((n) => n.id === target.id)?.contentHtml).toBe(target.contentHtml);
    await backend.transferNoteContentAndPurge(source, target, '<p>merged</p>');
    expect((await backend.listAllNotes()).find((n) => n.id === source.id)).toBeUndefined();
    expect((await backend.listAllNotes()).find((n) => n.id === target.id)?.contentHtml).toBe('<p>merged</p>');
  });

  it('keeps a trashed source intact when its parent was edited concurrently', async () => {
    const trash = await backend.upsertNote(makeNote('trashed-block', true));
    const parent = await backend.upsertNote(makeNote('edited-parent'));
    await backend.patchNote(parent.id, { contentHtml: '<p>newer</p>' });
    await expect(backend.transferNoteContentAndPurge(trash, parent, '<p>old + restored</p>')).rejects.toThrow();
    expect((await backend.listAllNotes()).find((n) => n.id === trash.id)?.deleted).toBe(true);
    expect((await backend.listAllNotes()).find((n) => n.id === parent.id)?.contentHtml).toBe('<p>newer</p>');
  });

  it('does not remove a date block when saving its trash record fails', async () => {
    const parent = await backend.upsertNote(makeNote('date-parent'));
    const trash = makeNote('date-trash', true);
    store.fail = true;
    await expect(backend.saveTransferredContent([], [{ ...parent, contentHtml: '' }, trash], {
      sections: [], notes: [[parent.id, parent.updatedAt]],
    })).rejects.toThrow();
    store.fail = false;
    const notes = await backend.listAllNotes();
    expect(notes.find((n) => n.id === parent.id)?.contentHtml).toBe(parent.contentHtml);
    expect(notes.find((n) => n.id === trash.id)).toBeUndefined();
  });

  it('recovers interrupted PDF metadata and keeps pending uploads after network failure', async () => {
    const meta = { id: 'pdf-1', name: 'file.pdf', sizeBytes: 3, pageCount: 1, annotations: [], createdAt: timestamp, updatedAt: timestamp };
    const pdf = { id: meta.id, name: meta.name, updatedAt: 1, sizeBytes: 3, data: Uint8Array.of(1, 2, 3).buffer, pendingUpload: true, pendingMetadata: meta };
    store.pdfs = [pdf];
    const upload = vi.spyOn(backend, 'uploadDocumentPdfToSync').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    await expect(backend.flushPendingDocumentPdfs()).rejects.toThrow('offline');
    expect(store.markUploaded).not.toHaveBeenCalled();
    expect((await backend.loadUiSettings()).documentiData?.savedDocuments).toContainEqual(meta);
    await backend.flushPendingDocumentPdfs();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(store.markUploaded).toHaveBeenCalledWith(pdf);
    expect((await backend.loadUiSettings()).documentiData?.savedDocuments.filter((doc) => doc.id === meta.id)).toHaveLength(1);
  });
  it('keeps an environment and its notes if the atomic deletion fails', async () => {
    const envId = 'env-medium-delete';
    const current = await backend.loadUiSettings();
    backend.patchUiSettings({ environments: [...current.environments, { id: envId, name: 'Test' }] });
    await backend.loadUiSettings();
    const note = await backend.upsertNote({ ...makeNote('env-delete-note'), environmentId: envId });
    store.fail = true;
    await expect(backend.deleteWorkspaceEnvironment(envId, [], [note.id], envId)).rejects.toThrow();
    store.fail = false;
    expect((await backend.loadUiSettings()).environments.some((e) => e.id === envId)).toBe(true);
    expect((await backend.listAllNotes()).some((n) => n.id === note.id)).toBe(true);
    await backend.deleteWorkspaceEnvironment(envId, [], [note.id], envId);
    expect((await backend.loadUiSettings()).environments.some((e) => e.id === envId)).toBe(false);
    expect((await backend.listAllNotes()).some((n) => n.id === note.id)).toBe(false);
  });

  it('rejects deleting an environment that gained a note after confirmation', async () => {
    const envId = 'env-changed-after-confirm';
    const current = await backend.loadUiSettings();
    backend.patchUiSettings({ environments: [...current.environments, { id: envId, name: 'Concurrent' }] });
    await backend.loadUiSettings();
    await backend.upsertNote({ ...makeNote('new-env-note'), environmentId: envId });
    await expect(backend.deleteWorkspaceEnvironment(envId, [], [], envId)).rejects.toThrow('cambiato');
    expect((await backend.loadUiSettings()).environments.some((env) => env.id === envId)).toBe(true);
  });

  it('rejects transferred content against a stale source revision', async () => {
    const original = await backend.upsertNote(makeNote('medium-transfer-source'));
    await backend.patchNote(original.id, { contentHtml: '<p>newer</p>' });
    await expect(backend.saveTransferredContent([], [{ ...original, contentHtml: '<p>stale</p>' }], {
      sections: [], notes: [[original.id, original.updatedAt]],
    })).rejects.toThrow('cambiata');
    expect((await backend.listAllNotes()).find((n) => n.id === original.id)?.contentHtml).toBe('<p>newer</p>');
  });

  it('rolls back optimistic preferences and notifies the UI when the disk write fails', async () => {
    const before = await backend.loadUiSettings();
    const failure = new Promise<Event>((resolve) => window.addEventListener(UI_SETTINGS_SAVE_FAILED_EVENT, resolve, { once: true }));
    store.fail = true;
    const target = before.sidebarWidth === 240 ? 280 : 240;
    backend.patchUiSettings({ sidebarWidth: target });
    expect(backend.getUiSettings().sidebarWidth).toBe(target);
    await failure;
    store.fail = false;
    expect(backend.getUiSettings().sidebarWidth).toBe(before.sidebarWidth);
    expect((await backend.loadUiSettings()).sidebarWidth).toBe(before.sidebarWidth);
  });

  it('does not drop a pending PDF deletion on Drive failure and retries it', async () => {
    const meta = { id: 'pdf-delete-medium', name: 'deleted.pdf', sizeBytes: 3, pageCount: 1, annotations: [], createdAt: timestamp, updatedAt: timestamp };
    await backend.saveImportedDocumentMeta(meta);
    const pending = { id: meta.id, name: meta.name, updatedAt: 1, sizeBytes: 3, data: Uint8Array.of(1,2,3).buffer, pendingDelete: true };
    store.pdfs = [pending];
    const remove = vi.spyOn(backend, 'deleteDocumentPdfFromSync').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    await expect(backend.flushPendingDocumentPdfs()).rejects.toThrow('offline');
    expect(store.markDeleted).not.toHaveBeenCalled();
    expect((await backend.loadUiSettings()).documentiData?.savedDocuments.find((doc) => doc.id === meta.id)?.deleted).toBe(true);
    await backend.flushPendingDocumentPdfs();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(store.markDeleted).toHaveBeenCalledWith(pending);
  });

});
