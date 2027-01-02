/**
 * Persistenza locale permanente (IndexedDB) dei file PDF mantenuti in memoria
 * nella sezione "Documenti".
 *
 * I metadati e le annotazioni sono sincronizzati in UiSettings.documentiData,
 * mentre i byte binari dei PDF salvati vengono memorizzati qui (per accesso
 * immediato offline) e sincronizzati anche su Google Drive appDataFolder.
 */

import type { DocumentiSavedDocumentMeta } from './documentiEngine';
import { webStoragePrefix, assertWebAccountContext } from '../services/webOAuth';

const DB_NAME = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  ? 'mylife-documenti-pdfs-v1' : `${webStoragePrefix}documenti-pdfs-v2`;
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';

export interface StoredDocumentPdf {
  id: string;
  name: string;
  sizeBytes: number;
  updatedAt: number;
  data: ArrayBuffer;
  pendingUpload?: boolean;
  pendingDelete?: boolean;
  pendingMetadata?: DocumentiSavedDocumentMeta;
}

function openDb(): Promise<IDBDatabase | null> {
  assertWebAccountContext();
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDocumentPdfBytes(
  id: string,
  name: string,
  bytes: Uint8Array | ArrayBuffer,
  pendingUpload = false,
  pendingMetadata?: DocumentiSavedDocumentMeta
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const buffer =
      bytes instanceof Uint8Array
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        : bytes.slice(0);
    const record: StoredDocumentPdf = {
      id,
      name,
      sizeBytes: buffer.byteLength,
      updatedAt: Date.now(),
      data: buffer as ArrayBuffer,
      pendingUpload,
      pendingMetadata,
    };
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        let saved = false;
        const req = store.get(id);
        req.onsuccess = () => {
          const existing = req.result as StoredDocumentPdf | undefined;
          if (!existing?.pendingDelete) {
            store.put(record);
            saved = true;
          }
        };
        tx.oncomplete = () => resolve(saved);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export async function loadDocumentPdfBytes(id: string): Promise<Uint8Array | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const record = await new Promise<StoredDocumentPdf | undefined>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result as StoredDocumentPdf | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!record || !(record.data instanceof ArrayBuffer) || record.data.byteLength === 0) {
      return null;
    }
    return new Uint8Array(record.data.slice(0));
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteDocumentPdfBytes(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

export async function clearAllDocumentPdfBytes(): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('Archivio PDF locale non disponibile.');
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      let pending = false;
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (cursor.value.pendingUpload || cursor.value.pendingDelete) {
            pending = true;
            tx.abort();
          } else cursor.continue();
        } else store.clear();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(pending
        ? new Error('Sono presenti PDF in attesa di sincronizzazione.')
        : tx.error ?? new Error('Pulizia PDF interrotta.'));
    });
  } finally { db.close(); }
}

/** A failed upload must remain pending across reloads. Read failures abort sync. */
export async function listPendingDocumentPdfs(): Promise<StoredDocumentPdf[]> {
  const db = await openDb();
  if (!db) throw new Error('Archivio PDF locale non disponibile.');
  try {
    return await new Promise<StoredDocumentPdf[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const records: StoredDocumentPdf[] = [];
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (cursor.value.pendingUpload || cursor.value.pendingDelete) records.push(cursor.value as StoredDocumentPdf);
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve(records);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error('Lettura PDF interrotta.'));
    });
  } finally { db.close(); }
}

export async function markDocumentPdfUploaded(record: StoredDocumentPdf): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('Archivio PDF locale non disponibile.');
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(record.id);
      req.onsuccess = () => {
        const current = req.result as StoredDocumentPdf | undefined;
        if (current?.updatedAt === record.updatedAt && current.pendingUpload && !current.pendingDelete) {
          store.put({ ...current, pendingUpload: false, pendingMetadata: undefined });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Salvataggio PDF interrotto.'));
    });
  } finally { db.close(); }
}

// Store the delete intent even when the binary has not been downloaded yet.
// Preserve any cached bytes until the remote deletion confirms.
export async function queueDocumentPdfDeletion(id: string): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('Archivio PDF locale non disponibile.');
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const existing = req.result as StoredDocumentPdf | undefined;
        store.put({
          ...(existing ?? { id, name: '', sizeBytes: 0, data: new ArrayBuffer(0) }),
          updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
          pendingUpload: false,
          pendingDelete: true,
          pendingMetadata: undefined,
        });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Eliminazione PDF interrotta.'));
    });
  } finally { db.close(); }
}

export async function markDocumentPdfDeleted(record: StoredDocumentPdf): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('Archivio PDF locale non disponibile.');
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(record.id);
      req.onsuccess = () => {
        const current = req.result as StoredDocumentPdf | undefined;
        if (current?.pendingDelete && current.updatedAt === record.updatedAt) store.delete(record.id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Eliminazione PDF interrotta.'));
    });
  } finally { db.close(); }
}
