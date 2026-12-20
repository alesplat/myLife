import type { Note } from '../types';
import { noteImageIds, restoreNoteImages, separateNoteImages } from './noteAttachments';

export interface ArchiveState<Metadata> {
  generation: number;
  metadata: Metadata;
}

export function createWebNoteStore<Metadata>(name: string) {
  let connection: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
          if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('attachments')) db.createObjectStore('attachments');
        };
        request.onblocked = () => {
          reject(new Error('Archivio locale bloccato da un’altra scheda. Chiudi le altre schede e riprova.'));
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            connection = undefined;
          };
          db.onclose = () => {
            connection = undefined;
          };
          resolve(db);
        };
      });
      void connection.catch(() => { connection = undefined; });
    }
    return connection;
  }

  function resetConnection(staleDb?: IDBDatabase) {
    connection = undefined;
    if (staleDb) {
      try { staleDb.close(); } catch { /* ignore */ }
    }
  }

  function isRetryableIdbError(err: unknown): boolean {
    if (!err) return true;
    const name = typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
    if (name === 'QuotaExceededError' || name === 'ConstraintError' || name === 'DataError') {
      return false;
    }
    if (
      name === 'InvalidStateError' ||
      name === 'AbortError' ||
      name === 'UnknownError' ||
      name === 'TransactionInactiveError'
    ) {
      return true;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return /IndexedDB interrotta|connection.*closing|database.*closed/i.test(msg);
  }

  async function withFreshRetry<T>(run: (db: IDBDatabase) => Promise<T>): Promise<T> {
    let db: IDBDatabase | undefined;
    try {
      db = await open();
      return await run(db);
    } catch (err) {
      if (!isRetryableIdbError(err)) throw err;
      resetConnection(db);
      await new Promise((resolve) => setTimeout(resolve, 60));
      const freshDb = await open();
      return await run(freshDb);
    }
  }

  return {
    async read(knownGeneration?: number) {
      const { state, rows, attachments } = await withFreshRetry((db) =>
        new Promise<{
          state: ArchiveState<Metadata> | undefined;
          rows: Note[] | undefined;
          attachments: Map<string, Blob>;
        }>((resolve, reject) => {
          const transaction = db.transaction(['state', 'notes', 'attachments'], 'readonly');
          let resolvedState: ArchiveState<Metadata> | undefined;
          let resolvedRows: Note[] | undefined;
          const resolvedAttachments = new Map<string, Blob>();

          transaction.onabort = () => reject(transaction.error ?? new Error('Lettura IndexedDB interrotta.'));
          transaction.onerror = () => reject(transaction.error ?? new Error('Errore durante la lettura IndexedDB.'));
          transaction.oncomplete = () => resolve({ state: resolvedState, rows: resolvedRows, attachments: resolvedAttachments });

          const stateReq = transaction.objectStore('state').get('current');
          stateReq.onsuccess = () => {
            resolvedState = stateReq.result as ArchiveState<Metadata> | undefined;
            if (!resolvedState || resolvedState.generation === knownGeneration) return;

            const notesReq = transaction.objectStore('notes').getAll();
            notesReq.onsuccess = () => {
              resolvedRows = (notesReq.result as Note[]) ?? [];
              const ids = new Set(resolvedRows.flatMap((note) => noteImageIds(note.contentHtml)));
              if (!ids.size) return;
              const attachmentStore = transaction.objectStore('attachments');
              for (const id of ids) {
                const blobReq = attachmentStore.get(id);
                blobReq.onsuccess = () => {
                  const blob = blobReq.result as Blob | undefined;
                  if (blob) {
                    resolvedAttachments.set(id, blob);
                  } else {
                    console.warn('[myLife] Allegato locale mancante in IndexedDB:', id);
                  }
                };
              }
            };
          };
        })
      );

      if (!state || !rows) return { state, notes: undefined };

      const dataUrlCache = new Map<string, Promise<string>>();
      const notes = await Promise.all(rows.map(async (note) => ({
        ...note,
        contentHtml: await restoreNoteImages(
          note.contentHtml,
          (id) => Promise.resolve(attachments.get(id)),
          dataUrlCache
        ),
      })));
      return { state, notes };
    },

    async write(previousGeneration: number, metadata: Metadata, changed: Note[], removed: string[], clear = false) {
      const attachments = new Map<string, Blob>();
      const rows = await Promise.all(changed.map(async (note) => ({
        ...note,
        contentHtml: await separateNoteImages(note.contentHtml, attachments),
      })));
      return withFreshRetry((db) =>
        new Promise<boolean>((resolve, reject) => {
          const transaction = db.transaction(['state', 'notes', 'attachments'], 'readwrite', { durability: 'relaxed' });
          let wrote = false;
          let failed: unknown = null;

          transaction.oncomplete = () => resolve(wrote);
          transaction.onabort = () => reject(failed ?? transaction.error ?? new Error('Transazione IndexedDB interrotta.'));
          transaction.onerror = () => {
            if (!failed) failed = transaction.error;
          };

          const stateStore = transaction.objectStore('state');
          const currentReq = stateStore.get('current');
          currentReq.onsuccess = () => {
            const current = currentReq.result as ArchiveState<Metadata> | undefined;
            if ((current?.generation ?? 0) !== previousGeneration) {
              wrote = false;
              return;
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
                const keyReq = attachmentStore.getKey(id);
                keyReq.onsuccess = () => {
                  if (keyReq.result === undefined) {
                    try {
                      attachmentStore.put(blob, id);
                    } catch (err) {
                      failed = err;
                      try { transaction.abort(); } catch { /* ignore */ }
                    }
                  }
                };
              }
              const nextGen = previousGeneration + 1;
              stateStore.put({ generation: nextGen, metadata }, 'current');

              // Garbage-collect orphaned attachments when notes are removed or periodically every 25 writes
              if (!clear && (removed.length > 0 || nextGen % 25 === 0)) {
                const allNotesReq = noteStore.getAll();
                allNotesReq.onsuccess = () => {
                  const liveRows = (allNotesReq.result as Note[]) ?? [];
                  const referenced = new Set<string>(attachments.keys());
                  for (const note of liveRows) {
                    for (const imgId of noteImageIds(note.contentHtml)) {
                      referenced.add(imgId);
                    }
                  }
                  const allKeysReq = attachmentStore.getAllKeys();
                  allKeysReq.onsuccess = () => {
                    const storedKeys = (allKeysReq.result as IDBValidKey[]) ?? [];
                    for (const key of storedKeys) {
                      if (typeof key === 'string' && !referenced.has(key)) {
                        attachmentStore.delete(key);
                      }
                    }
                  };
                };
              }

              wrote = true;
            } catch (error) {
              failed = error;
              try { transaction.abort(); } catch { /* ignore */ }
            }
          };
        })
      );
    },
  };
}
