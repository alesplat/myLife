import type { Note } from '../types';
import { noteImageIds, restoreNoteImages, separateNoteImages } from './noteAttachments';

export interface ArchiveState<Metadata> {
  generation: number;
  metadata: Metadata;
}

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Transazione IndexedDB interrotta.'));
  });
}

export function createWebNoteStore<Metadata>(name: string) {
  let connection: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('state');
          request.result.createObjectStore('notes', { keyPath: 'id' });
          request.result.createObjectStore('attachments');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            connection = undefined;
          };
          resolve(db);
        };
      });
      void connection.catch(() => { connection = undefined; });
    }
    return connection;
  }

  return {
    async read(knownGeneration?: number) {
      const db = await open();
      const transaction = db.transaction(['state', 'notes', 'attachments'], 'readonly');
      const state = await readRequest<ArchiveState<Metadata> | undefined>(transaction.objectStore('state').get('current'));
      if (!state || state.generation === knownGeneration) return { state, notes: undefined };

      const rows = await readRequest<Note[]>(transaction.objectStore('notes').getAll());
      const ids = new Set(rows.flatMap((note) => noteImageIds(note.contentHtml)));
      const attachments = new Map(await Promise.all(Array.from(ids, async (id) => {
        const blob = await readRequest<Blob | undefined>(transaction.objectStore('attachments').get(id));
        if (!blob) throw new Error('Un allegato locale non è leggibile. Le note originali sono state conservate.');
        return [id, blob] as const;
      })));
      const notes = await Promise.all(rows.map(async (note) => ({
        ...note,
        contentHtml: await restoreNoteImages(note.contentHtml, (id) => Promise.resolve(attachments.get(id)!)),
      })));
      return { state, notes };
    },

    async write(previousGeneration: number, metadata: Metadata, changed: Note[], removed: string[], clear = false) {
      const attachments = new Map<string, Blob>();
      const rows = await Promise.all(changed.map(async (note) => ({
        ...note,
        contentHtml: await separateNoteImages(note.contentHtml, attachments),
      })));
      const db = await open();
      const transaction = db.transaction(['state', 'notes', 'attachments'], 'readwrite', { durability: 'strict' });
      const completion = committed(transaction);
      void completion.catch(() => {});
      const stateStore = transaction.objectStore('state');
      const current = await readRequest<ArchiveState<Metadata> | undefined>(stateStore.get('current'));
      if ((current?.generation ?? 0) !== previousGeneration) {
        await completion;
        return false;
      }
      try {
        const noteStore = transaction.objectStore('notes');
        const attachmentStore = transaction.objectStore('attachments');
        if (clear) {
          noteStore.clear();
          attachmentStore.clear();
          stateStore.clear();
        }
        for (const row of rows) noteStore.put(row);
        for (const id of removed) noteStore.delete(id);
        // Add only missing blobs. Text edits generally keep the same attachment references.
        for (const [id, blob] of attachments) {
          const request = attachmentStore.getKey(id);
          request.onsuccess = () => {
            if (request.result === undefined) attachmentStore.put(blob, id);
          };
        }
        stateStore.put({ generation: previousGeneration + 1, metadata }, 'current');
      } catch (error) {
        transaction.abort();
        await completion.catch(() => {});
        throw error;
      }
      await completion;
      return true;
    },
  };
}
